/**
 * 持仓成本台 · 服务端
 *
 * 只做三件事：
 *   1. 把 state.json 读写到本机磁盘（自动持久化，重启还在）
 *   2. 提供 GET  /positions/state   读取全部数据
 *   3. 提供 POST /positions/action  修改数据并落盘
 *
 * 没有联网、没有行情、没有遥测。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { spawn, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import seed from './seed.js'

const ROUTE = '/positions'
const ROUTE_THEORY = '/theory'
const MAX_BODY_BYTES = 8 * 1024 * 1024
const HERE = dirname(fileURLToPath(import.meta.url))

export const inject = ['webServer', 'llm', 'agentDefaultModel', 'attachments']

/* ------------------------------------------------------------------ 数据目录 */

function resolveDataDir(config) {
  const explicit = typeof config?.dataDir === 'string' ? config.dataDir.trim() : ''
  if (explicit) return resolve(explicit)

  const env = typeof process.env.DSH_POSITIONS_DATA === 'string' ? process.env.DSH_POSITIONS_DATA.trim() : ''
  if (env) return resolve(env)

  // 仓库内 data/ 只给开发时用；装进 node_modules 后绝不写那里
  const repoData = join(HERE, 'data')
  if (!HERE.includes('node_modules') && existsSync(join(repoData, 'state.json'))) return repoData

  const base = process.env.LOCALAPPDATA || join(homedir(), '.local', 'share')
  return join(base, 'dsh-positions')
}

/* -------------------------------------------------------------------- 规范化 */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback)
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

function normalizeRecord(raw) {
  if (!isObject(raw)) return null
  const rawDate = str(raw.date)
  const dateMatch = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/.exec(rawDate)
  if (!dateMatch) return null
  const date = dateMatch[1]
  const time = dateMatch[2] || str(raw.time).slice(0, 8)
  const sideRaw = str(raw.side).trim()
  const side = sideRaw === '卖出' || sideRaw === '卖'
    ? '卖出'
    : sideRaw === '买入' || sideRaw === '买'
      ? '买入'
      : ['分红', '红利', '股息', '派息'].includes(sideRaw)
        ? '分红'
        : ['红利税', '分红税', '扣税', '税'].includes(sideRaw)
          ? '红利税'
          : null
  if (!side) return null
  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''
  const groupId = /^[A-Za-z0-9_-]{1,24}$/.test(String(raw.groupId || '')) ? String(raw.groupId) : ''
  const groupLabel = str(raw.groupLabel).slice(0, 12)
  if (side === '分红' || side === '红利税') {
    let amount
    if (raw.amount !== undefined) amount = Math.abs(num(raw.amount))
    else if (num(raw.price) > 0 && num(raw.qty) > 0) amount = Math.abs(num(raw.price) * num(raw.qty))
    else amount = Math.abs(num(raw.fee !== undefined ? raw.fee : (raw.price !== undefined ? raw.price : raw.qty)))
    if (!(amount > 0)) return null
    return { date, time, side, amount, excluded: raw.excluded === true, color, groupId, groupLabel }
  }
  const price = num(raw.price)
  const qty = num(raw.qty)
  if (price <= 0 || qty <= 0) return null
  const record = { date, time, side, price, qty, excluded: raw.excluded === true, color, groupId, groupLabel }
  if (raw.feeOverride !== undefined && raw.feeOverride !== null && raw.feeOverride !== '') {
    const fee = num(raw.feeOverride, NaN)
    if (Number.isFinite(fee) && fee >= 0) record.feeOverride = fee
  }
  return record
}

function normalizeStock(raw) {
  if (!isObject(raw) || !str(raw.name).trim()) return null
  return {
    name: str(raw.name).trim(),
    group: str(raw.group).trim(),
    price: Math.max(0, num(raw.price)),
    dayPnl: num(raw.dayPnl),
    archived: raw.archived === true,
    note: str(raw.note).slice(0, 500),
    variant: str(raw.variant).slice(0, 40),
    order: Math.max(0, num(raw.order, 0)),
    fields: isObject(raw.fields)
      ? Object.keys(raw.fields).reduce((acc, k) => { acc[k] = str(raw.fields[k]).slice(0, 200); return acc }, {})
      : {},
    records: Array.isArray(raw.records) ? raw.records.map(normalizeRecord).filter(Boolean) : []
  }
}

const DEFAULT_COLUMNS = [
  { key: 'stock', label: '股票', builtin: true },
  { key: 'date', label: '日期', builtin: true },
  { key: 'side', label: '方向', builtin: true },
  { key: 'price', label: '价格', builtin: true },
  { key: 'qty', label: '数量', builtin: true },
  { key: 'fee', label: '费用', builtin: true },
  { key: 'net', label: '当次含费用投入', builtin: true },
  { key: 'cumQty', label: '累计数量', builtin: true },
  { key: 'cumInvest', label: '累计投入', builtin: true },
  { key: 'cost', label: '累计成本', builtin: true }
]

function normalizeColumn(raw) {
  if (!isObject(raw)) return null
  const key = str(raw.key).trim()
  const label = str(raw.label).trim()
  if (!key || !label) return null
  const column = {
    key,
    label: label.slice(0, 20),
    builtin: raw.builtin === true,
    visible: raw.visible !== false,
    desc: str(raw.desc).slice(0, 200)
  }
  const src = raw.source
  if (isObject(src) && src.kind === 'standard') {
    const standardId = str(src.standardId).trim().slice(0, 40)
    const datasetId = str(src.datasetId).trim().slice(0, 60)
    const output = str(src.output).trim().slice(0, 20)
    if ((standardId || datasetId) && output) {
      column.source = {
        kind: 'standard',
        standardId,
        datasetId,
        output,
        matchField: str(src.matchField).trim().slice(0, 30) || 'f_stock'
      }
    }
  }
  return column
}

function clampRate(value, fallback) {
  const n = num(value, fallback)
  return n >= 0 && n <= 0.05 ? n : fallback
}

function normalizeCategory(raw, fallbackName) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim() || fallbackName
  if (!name) return null
  return {
    id: str(raw.id).trim() || 'cat-' + name,
    name: name.slice(0, 20),
    commissionRate: clampRate(raw.commissionRate, 0.00025),
    minCommission: Math.max(0, num(raw.minCommission, 5)),
    stampDutyRate: clampRate(raw.stampDutyRate, 0.0005),
    transferFeeRate: clampRate(raw.transferFeeRate, 0.00001),
    otherFixed: Math.max(0, num(raw.otherFixed, 0)),
    note: str(raw.note).slice(0, 200)
  }
}

function normalizeRule(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  let categories = Array.isArray(raw.categories) ? raw.categories.map((c) => normalizeCategory(c, '品种')).filter(Boolean) : []
  if (categories.length === 0) {
    categories = [
      normalizeCategory({
        name: 'A股',
        commissionRate: raw.commissionRate,
        minCommission: raw.minCommission,
        stampDutyRate: raw.stampDutyRate,
        transferFeeRate: raw.transferFeeRate,
        otherFixed: raw.otherFixed
      }, 'A股'),
      normalizeCategory({
        id: 'cat-etf',
        name: 'ETF',
        commissionRate: raw.commissionRate === undefined ? 0.00025 : raw.commissionRate,
        minCommission: raw.minCommission === undefined ? 5 : raw.minCommission,
        stampDutyRate: 0,
        transferFeeRate: 0,
        otherFixed: 0
      }, 'ETF')
    ]
  }
  const unique = []
  const seen = new Set()
  for (const category of categories) {
    if (seen.has(category.id)) continue
    seen.add(category.id)
    unique.push(category)
  }
  return {
    id: str(raw.id).trim() || 'rule-' + name,
    name,
    categories: unique,
    note: str(raw.note).slice(0, 200),
    image: str(raw.image).slice(0, 400000)
  }
}

function normalizeState(raw) {
  const state = isObject(raw) ? raw : {}
  const stocks = Array.isArray(state.stocks) ? state.stocks.map(normalizeStock).filter(Boolean) : []
  let rules = Array.isArray(state.feeRules) ? state.feeRules.map(normalizeRule).filter(Boolean) : []
  if (rules.length === 0) rules = seed.feeRules.map(normalizeRule).filter(Boolean)
  const activeFeeRule = rules.some((r) => r.id === state.activeFeeRule) ? state.activeFeeRule : rules[0].id
  const ui = isObject(state.ui)
    ? { colorSides: state.ui.colorSides !== false, ledgerLimit: Math.max(10, Math.min(500, Math.round(num(state.ui.ledgerLimit, 50)))) }
    : { colorSides: true, ledgerLimit: 50 }
  const groupOrder = Array.isArray(state.groupOrder) ? state.groupOrder.map((g) => str(g).trim()).filter(Boolean) : []
  let columns = Array.isArray(state.columns) ? state.columns.map(normalizeColumn).filter(Boolean) : []
  if (columns.length === 0) columns = DEFAULT_COLUMNS.map((c) => Object.assign({}, c))
  if (!columns.some((c) => c.key === 'note')) {
    const costIndex = columns.findIndex((c) => c.key === 'cost')
    const noteColumn = { key: 'note', label: '备注', builtin: true }
    if (costIndex >= 0) columns.splice(costIndex + 1, 0, noteColumn)
    else columns.push(noteColumn)
  }
  const charts = {}
  if (isObject(state.charts)) {
    for (const key of Object.keys(state.charts)) {
      const value = state.charts[key]
      if (!isObject(value)) continue
      const metrics = ['cost', 'cumInvest', 'cumQty', 'net']
      const types = ['line', 'bar', 'area']
      const pickType = (v) => (types.includes(v) ? v : 'line')
      const pickMetric = (v, fallback) => (metrics.includes(v) ? v : fallback)
      const secondary = ['none', 'imported'].includes(value.secondary)
        ? value.secondary
        : (['none', 'imported'].includes(value.compare) ? value.compare : pickMetric(value.secondary || value.compare, 'none'))
      charts[str(key).slice(0, 40)] = {
        primary: pickMetric(value.primary, 'cost'),
        primaryType: pickType(value.primaryType || value.type),
        secondary,
        secondaryType: pickType(value.secondaryType || value.type),
        windowSize: Math.max(5, Math.min(200, Math.round(num(value.windowSize, 30)))),
        workdays: value.workdays === true
      }
    }
  }
  return {
    version: 1,
    ui,
    groupOrder,
    charts,
    columns,
    feeRules: rules,
    activeFeeRule,
    feeRate: num(state.feeRate) > 0 ? num(state.feeRate) : 0.0003,
    vision: {
      enabled: state.vision?.enabled === true,
      baseUrl: str(state.vision?.baseUrl).slice(0, 300),
      apiKey: str(state.vision?.apiKey).slice(0, 300),
      model: str(state.vision?.model).slice(0, 100)
    },
    tags: Array.isArray(state.tags) ? state.tags.map((t) => str(t).trim()).filter(Boolean) : seed.tags.slice(),
    activeTags: Array.isArray(state.activeTags) ? state.activeTags.map((t) => str(t).trim()).filter(Boolean) : [],
    calc: isObject(state.calc) ? state.calc : {},
    stocks
  }
}

/* ------------------------------------------------------------------ xlsx */

function unzipEntries(buf) {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw bad('不是有效的 xlsx 文件')
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  const files = {}
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break
    const method = buf.readUInt16LE(off + 10)
    const csize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    const lNameLen = buf.readUInt16LE(localOff + 26)
    const lExtraLen = buf.readUInt16LE(localOff + 28)
    const dataStart = localOff + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(dataStart, dataStart + csize)
    files[name] = method === 0 ? raw : inflateRawSync(raw)
    off += 46 + nameLen + extraLen + commentLen
  }
  return files
}

function xmlText(xml) {
  return String(xml)
    .replace(/<\/?t[^>]*>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
}

function colIndex(ref) {
  const letters = (String(ref).match(/^[A-Z]+/) || ['A'])[0]
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function parseXlsx(buf) {
  const files = unzipEntries(buf)
  const sheetName = Object.keys(files).find((n) => /^xl\/worksheets\/sheet1\.xml$/.test(n)) || Object.keys(files).find((n) => /^xl\/worksheets\/.*\.xml$/.test(n))
  if (!sheetName) throw bad('xlsx 里找不到工作表')
  const sharedXml = files['xl/sharedStrings.xml'] ? files['xl/sharedStrings.xml'].toString('utf8') : ''
  const shared = []
  for (const m of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(xmlText(m[1]))

  const sheetXml = files[sheetName].toString('utf8')
  const lines = []
  for (const rowMatch of sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = []
    for (const c of rowMatch[1].matchAll(/<c\s+([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]
      const body = c[3] || ''
      const type = (attrs.match(/\bt="([^"]+)"/) || [])[1] || ''
      const ref = (attrs.match(/\br="([^"]+)"/) || [])[1] || ''
      const rawValue = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1]
      let value = ''
      if (type === 's') value = shared[Number(rawValue)] ?? ''
      else if (type === 'inlineStr') value = xmlText((body.match(/<is>([\s\S]*?)<\/is>/) || [])[1] || '')
      else if (rawValue !== undefined) value = xmlText(rawValue)
      const index = ref ? colIndex(ref) : cells.length
      cells[index] = String(value).trim()
    }
    const line = cells.map((v) => v ?? '').join(',').replace(/,+$/, '')
    if (line.trim()) lines.push(line)
  }
  return lines
}

function splitDelimitedLine(line, delimiter) {
  const out = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

function cjkScore(text) {
  let score = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)
    if (c === 0xfffd) score -= 10
    else if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) score += 4
    else if (c >= 0x3000 && c <= 0x303f) score += 2
  }
  return score
}

function decodeTextBuffer(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  let utf8 = null
  try { utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buffer) } catch { /* 不是 UTF-8 */ }
  let gbk = null
  try { gbk = new TextDecoder('gbk').decode(buffer) } catch { /* 没有 gbk 解码器 */ }
  if (utf8 && gbk) {
    const u = cjkScore(utf8)
    const g = cjkScore(gbk)
    if (u > 0 && u >= g * 0.6) return utf8
    return g > u ? gbk : utf8
  }
  if (utf8) return utf8
  if (gbk) return gbk
  return buffer.toString('utf8')
}

function readTableFile(filePath) {
  const ext = extname(filePath).toLowerCase()
  let lines
  if (ext === '.xlsx' || ext === '.xlsm') lines = parseXlsx(readFileSync(filePath))
  else {
    const buf = readFileSync(filePath)
    const text = decodeTextBuffer(buf).replace(/^\uFEFF/, '')
    lines = text.split(/\r?\n/).filter((l) => l.trim())
  }
  if (!lines.length) throw bad('文件是空的')
  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const header = splitDelimitedLine(lines[0], delimiter).map((h) => h.trim())
  const rows = lines.slice(1)
    .map((line) => splitDelimitedLine(line, delimiter).map((c) => c.trim()))
    .filter((cells) => cells.some((c) => c !== ''))
  return { header, rows }
}

function normalizeFileSource(raw) {
  if (!isObject(raw)) return null
  const filePath = str(raw.path).trim()
  if (!filePath) return null
  return {
    path: filePath.slice(0, 500),
    headerRow: Math.max(1, Math.round(Number(raw.headerRow) || 1)),
    header: Array.isArray(raw.header) ? raw.header.map((h) => str(h).slice(0, 60)).slice(0, 60) : [],
    syncedAt: str(raw.syncedAt)
  }
}

function numericCell(value) {
  const text = String(value === undefined || value === null ? '' : value).replace(/,/g, '').replace(/%$/, '').trim()
  if (!text) return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

function datasetFromTable(filePath, name, table) {
  const fields = table.header.map((label, i) => {
    const values = table.rows.map((r) => r[i]).filter((v) => v !== undefined && v !== '')
    const numeric = values.length > 0 && values.every((v) => numericCell(v) !== null)
    return { key: 'f' + (i + 1), label: label || ('列' + (i + 1)), type: numeric ? 'number' : 'text', unit: '', options: [] }
  })
  const timeIndex = table.header.findIndex((h) => /时间|日期/.test(h))
  const dateOfCells = (cells) => {
    const raw = timeIndex >= 0 ? String(cells[timeIndex] || '') : ''
    const hit = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
    return hit ? hit[1] + '-' + String(hit[2]).padStart(2, '0') + '-' + String(hit[3]).padStart(2, '0') : ''
  }
  const rows = table.rows.map((cells) => {
    const values = {}
    fields.forEach((f, i) => {
      const v = cells[i]
      if (v === undefined || v === '') return
      values[f.key] = f.type === 'number' ? (numericCell(v) === null ? v : numericCell(v)) : v
    })
    return { id: newRowId(), date: dateOfCells(cells), values, tags: [] }
  })
  return normalizeDataset({
    id: 'ds-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    kind: 'table',
    name,
    note: '文件源：' + filePath,
    fields,
    derived: [],
    rows,
    fileSource: { path: filePath, headerRow: 1, header: table.header, syncedAt: new Date().toISOString() }
  })
}

/* -------------------------------------------------------------------- 动作 */

function findStock(state, name) {
  return state.stocks.find((s) => s.name === name) || null
}

const recordKey = (record) => String(record.date || '') + 'T' + String(record.time || '00:00:00')

function insertRecordChronologically(list, record) {
  const key = recordKey(record)
  let index = list.length
  for (let i = 0; i < list.length; i++) {
    if (recordKey(list[i]) > key) { index = i; break }
  }
  list.splice(index, 0, record)
  return list
}

function sortRecordsChronologically(list) {
  return list.slice().sort((a, b) => {
    const ka = recordKey(a)
    const kb = recordKey(b)
    return ka === kb ? 0 : ka > kb ? 1 : -1
  })
}

const actions = {
  addTrade(state, payload) {
    const name = str(payload?.name).trim()
    const record = normalizeRecord(payload)
    if (!name) throw bad('缺少股票名称')
    if (!record) throw bad('成交记录不完整（日期/方向/价格/数量）')
    let stock = findStock(state, name)
    if (!stock) {
      stock = { name, group: str(payload?.group).trim(), price: 0, dayPnl: 0, records: [] }
      state.stocks.push(stock)
    }
    insertRecordChronologically(stock.records, record)
    if (payload?.price !== undefined && !stock.price) stock.price = record.price
    return state
  },

  addColumn(state, payload) {
    const label = str(payload?.label).trim()
    if (!label) throw bad('列名不能为空')
    if (state.columns.filter((c) => !c.builtin).length >= 10) throw bad('自定义列最多 10 个')
    const column = {
      key: 'c' + Date.now(),
      label: label.slice(0, 20),
      builtin: false,
      visible: payload?.visible !== false,
      desc: str(payload?.desc).slice(0, 200)
    }
    const src = payload?.source
    if (isObject(src) && src.kind === 'standard') {
      const standardId = str(src.standardId).trim().slice(0, 40)
      const datasetId = str(src.datasetId).trim().slice(0, 60)
      const output = str(src.output).trim().slice(0, 20)
      if ((standardId || datasetId) && output) {
        column.source = {
          kind: 'standard',
          standardId,
          datasetId,
          output,
          matchField: str(src.matchField).trim().slice(0, 30) || 'f_stock'
        }
      }
    }
    state.columns.push(column)
    return state
  },

  updateColumn(state, payload) {
    const key = str(payload?.key).trim()
    const column = state.columns.find((c) => c.key === key)
    if (!column) throw bad('找不到这列')
    const patch = isObject(payload?.patch) ? payload.patch : {}
    if (patch.visible !== undefined) column.visible = patch.visible !== false
    if (patch.desc !== undefined) column.desc = str(patch.desc).slice(0, 200)
    if (patch.label !== undefined) {
      const label = str(patch.label).trim()
      if (!label) throw bad('列名不能为空')
      column.label = label.slice(0, 20)
    }
    return state
  },

  deleteColumn(state, payload) {
    const key = str(payload?.key).trim()
    const column = state.columns.find((c) => c.key === key)
    if (!column) throw bad('找不到这列')
    if (column.builtin) throw bad('内置列不能删除')
    state.columns = state.columns.filter((c) => c.key !== key)
    state.stocks.forEach((s) => { if (s.fields) delete s.fields[key] })
    return state
  },

  moveColumn(state, payload) {
    const key = str(payload?.key).trim()
    const dir = num(payload?.dir, 0) > 0 ? 1 : -1
    const index = state.columns.findIndex((c) => c.key === key)
    const next = index + dir
    if (index < 0 || next < 0 || next >= state.columns.length) return state
    const list = state.columns.slice()
    const tmp = list[index]
    list[index] = list[next]
    list[next] = tmp
    state.columns = list
    return state
  },

  setVision(state, payload) {
    state.vision = {
      enabled: payload?.enabled === true,
      baseUrl: str(payload?.baseUrl).slice(0, 300),
      apiKey: str(payload?.apiKey).slice(0, 300),
      model: str(payload?.model).slice(0, 100)
    }
    return state
  },

  setChart(state, payload) {
    const name = str(payload?.name).trim()
    if (!name) throw bad('缺少股票名称')
    const chart = isObject(payload?.chart) ? payload.chart : {}
    const metrics = ['cost', 'cumInvest', 'cumQty', 'net']
    const types = ['line', 'bar', 'area']
    const pickType = (v) => (types.includes(v) ? v : 'line')
    const pickMetric = (v, fallback) => (metrics.includes(v) ? v : fallback)
    state.charts[name] = {
      primary: pickMetric(chart.primary, 'cost'),
      primaryType: pickType(chart.primaryType || chart.type),
      secondary: ['none', 'imported'].includes(chart.secondary) ? chart.secondary : pickMetric(chart.secondary, 'none'),
      secondaryType: pickType(chart.secondaryType || chart.type),
      windowSize: Math.max(5, Math.min(200, Math.round(num(chart.windowSize, 30)))),
      workdays: chart.workdays === true
    }
    return state
  },

  setNote(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.note = str(payload?.note).slice(0, 500)
    return state
  },

  setField(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    const key = str(payload?.key).trim()
    if (!stock) throw bad('找不到这只股票')
    if (!state.columns.some((c) => c.key === key && !c.builtin)) throw bad('找不到这列')
    stock.fields = stock.fields || {}
    stock.fields[key] = str(payload?.value).slice(0, 200)
    return state
  },

  archiveStock(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.archived = true
    return state
  },

  unarchiveStock(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.archived = false
    return state
  },

  saveFeeRule(state, payload) {
    const rule = normalizeRule(payload?.rule)
    if (!rule) throw bad('费率规则不完整')
    const index = state.feeRules.findIndex((r) => r.id === rule.id)
    if (index >= 0) state.feeRules[index] = rule
    else state.feeRules.push(rule)
    if (!state.feeRules.some((r) => r.id === state.activeFeeRule)) state.activeFeeRule = rule.id
    return state
  },

  deleteFeeRule(state, payload) {
    const id = str(payload?.id).trim()
    if (state.feeRules.length <= 1) throw bad('至少保留一条费率规则')
    state.feeRules = state.feeRules.filter((r) => r.id !== id)
    if (!state.feeRules.some((r) => r.id === state.activeFeeRule)) state.activeFeeRule = state.feeRules[0].id
    return state
  },

  setActiveFeeRule(state, payload) {
    const id = str(payload?.id).trim()
    if (!state.feeRules.some((r) => r.id === id)) throw bad('找不到这条费率规则')
    state.activeFeeRule = id
    return state
  },

  deleteStock(state, payload) {
    const name = str(payload?.name).trim()
    state.stocks = state.stocks.filter((s) => s.name !== name)
    delete state.calc[name]
    return state
  },

  deleteRecord(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票')

    let index = num(payload?.index, -1)
    const match = payload?.match
    if (isObject(match)) {
      index = stock.records.findIndex(
        (r) =>
          r.date === match.date &&
          r.side === match.side &&
          Number(r.price) === Number(match.price) &&
          Number(r.qty) === Number(match.qty)
      )
    }
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条成交')
    stock.records.splice(index, 1)
    return state
  },

  setUi(state, payload) {
    const next = Object.assign({ colorSides: true, ledgerLimit: 50 }, state.ui || {})
    if (payload && payload.colorSides !== undefined) next.colorSides = payload.colorSides !== false
    if (payload && payload.ledgerLimit !== undefined) {
      next.ledgerLimit = Math.max(10, Math.min(500, Math.round(num(payload.ledgerLimit, 50))))
    }
    state.ui = next
    return state
  },

  updateRecord(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    const current = stock.records[index]
    if (!current) throw bad('找不到这条记录')
    const patch = isObject(payload?.patch) ? payload.patch : {}
    const next = Object.assign({}, current)
    if (patch.date !== undefined) next.date = str(patch.date)
    if (patch.time !== undefined) next.time = str(patch.time)
    if (patch.side !== undefined) next.side = str(patch.side)
    if (patch.price !== undefined) next.price = patch.price
    if (patch.qty !== undefined) next.qty = patch.qty
    if (patch.feeOverride !== undefined) {
      next.feeOverride = patch.feeOverride === '' || patch.feeOverride === null ? undefined : patch.feeOverride
    }
    if (patch.amount !== undefined) next.amount = patch.amount
    const normalized = normalizeRecord(next)
    if (!normalized) throw bad('改完的数据不合法')
    const timeChanged = String(normalized.date) !== String(current.date) ||
      String(normalized.time || '') !== String(current.time || '')
    stock.records[index] = normalized
    if (timeChanged) stock.records = sortRecordsChronologically(stock.records)
    return state
  },

  setRecordColor(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条记录')
    const color = String(payload?.color || '')
    stock.records[index].color = /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : ''
    return state
  },

  toggleExcluded(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条记录')
    stock.records[index].excluded = payload?.excluded === true
    return state
  },

  setRecordsGroup(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const indexes = Array.isArray(payload?.indexes) ? payload.indexes.map((n) => Number(n)) : []
    const groupId = String(payload?.groupId || '').slice(0, 24)
    const groupLabel = str(payload?.groupLabel).slice(0, 12)
    if (!groupId || !groupLabel) throw bad('分组信息不完整')
    const chartRule = payload?.chartRule === true
    const already = indexes.filter((i) => stock.records[i] && stock.records[i].groupLabel)
    if (already.length) throw bad('已标记过分组的行不能重复标记，请先清除分组')
    for (const index of indexes) {
      const record = stock.records[index]
      if (!record) continue
      record.groupId = groupId
      record.groupLabel = groupLabel
      if (chartRule) record.excluded = record.side === '买入'
    }
    return state
  },

  clearRecordsGroup(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const indexes = Array.isArray(payload?.indexes) ? payload.indexes.map((n) => Number(n)) : []
    for (const index of indexes) {
      const record = stock.records[index]
      if (!record) continue
      record.groupId = ''
      record.groupLabel = ''
    }
    return state
  },

  sortRecords(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.records = stock.records
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        const ka = String(a.r.date) + 'T' + String(a.r.time || '00:00:00')
        const kb = String(b.r.date) + 'T' + String(b.r.time || '00:00:00')
        return ka === kb ? a.i - b.i : ka.localeCompare(kb)
      })
      .map((x) => x.r)
    return state
  },

  setRecordsTime(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const items = Array.isArray(payload?.items) ? payload.items : []
    for (const item of items) {
      const index = num(item?.index, -1)
      const record = stock.records[index]
      if (!record) continue
      const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(str(item?.time).trim())
      if (!m) continue
      record.time = String(m[1]).padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00')
    }
    stock.records = sortRecordsChronologically(stock.records)
    return state
  },

  moveRecord(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    const dir = num(payload?.dir, 0) > 0 ? 1 : -1
    const target = index + dir
    if (index < 0 || index >= stock.records.length || target < 0 || target >= stock.records.length) return state
    const list = stock.records.slice()
    const tmp = list[index]
    list[index] = list[target]
    list[target] = tmp
    stock.records = list
    return state
  },

  setGroupOrder(state, payload) {
    const order = Array.isArray(payload?.order) ? payload.order.map((g) => str(g).trim()).filter(Boolean) : []
    state.groupOrder = Array.from(new Set(order))
    return state
  },

  moveStock(state, payload) {
    const name = str(payload?.name).trim()
    const dir = num(payload?.dir, 0) > 0 ? 1 : -1
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票')
    const group = stock.group || ''
    const siblings = state.stocks.filter((s) => (s.group || '') === group).sort((a, b) => (a.order || 0) - (b.order || 0))
    const index = siblings.findIndex((s) => s.name === name)
    const target = index + dir
    if (index < 0 || target < 0 || target >= siblings.length) return state
    const list = siblings.slice()
    const tmp = list[index]
    list[index] = list[target]
    list[target] = tmp
    list.forEach((item, i) => { item.order = i })
    return state
  },

  setVariant(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.variant = str(payload?.variant).slice(0, 40)
    return state
  },

  setGroup(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.group = str(payload?.group).trim()
    return state
  },

  setPrice(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const price = num(payload?.price)
    if (price < 0) throw bad('价格不能为负')
    stock.price = price
    return state
  },

  setDayPnl(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.dayPnl = num(payload?.dayPnl)
    return state
  },

  setFeeRate(state, payload) {
    const rate = num(payload?.feeRate)
    if (!(rate >= 0 && rate <= 0.01)) throw bad('费率应在 0 ~ 0.01 之间')
    state.feeRate = rate
    return state
  },

  addTag(state, payload) {
    const label = str(payload?.label).trim()
    if (!label) throw bad('标签不能为空')
    if (!state.tags.includes(label)) state.tags.push(label)
    return state
  },

  removeTag(state, payload) {
    const label = str(payload?.label).trim()
    state.tags = state.tags.filter((t) => t !== label)
    state.activeTags = state.activeTags.filter((t) => t !== label)
    return state
  },

  toggleTag(state, payload) {
    const label = str(payload?.label).trim()
    if (!state.tags.includes(label)) return state
    state.activeTags = state.activeTags.includes(label)
      ? state.activeTags.filter((t) => t !== label)
      : state.activeTags.concat(label)
    return state
  },

  saveCalc(state, payload) {
    const name = str(payload?.name).trim()
    if (!name) throw bad('缺少股票名称')
    const rows = Array.isArray(payload?.rows) ? payload.rows : []
    state.calc[name] = rows.slice(0, 20).map((row) => ({
      side: row?.side === '卖出' ? '卖出' : '买入',
      price: row?.price === '' || row?.price === undefined ? '' : num(row.price),
      qty: row?.qty === '' || row?.qty === undefined ? '' : num(row.qty),
      saved: row?.saved === true
    }))
    return state
  }
}

const OCR_SCRIPT = [
  'param([string]$Path)',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]',
  '$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]',
  '$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType=WindowsRuntime]',
  '$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation`1" })[0]',
  'function Await($op, $type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; return $task.Result }',
  '$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])',
  '$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
  'if (-not $engine) { $lang = New-Object Windows.Globalization.Language -ArgumentList "zh-Hans"; $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) }',
  'if (-not $engine) { Write-Output "NO_ENGINE"; exit 1 }',
  '$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  'foreach ($line in $result.Lines) { Write-Output $line.Text }'
].join('\n')


function buildTableRows(words) {
  const list = (Array.isArray(words) ? words : [])
    .filter((w) => w && typeof w.t === 'string' && Number.isFinite(Number(w.x)) && Number.isFinite(Number(w.y)))
    .map((w) => ({ t: w.t, x: Number(w.x), y: Number(w.y), h: Number(w.h) || 12 }))
  if (!list.length) return []
  const heights = list.map((w) => w.h).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 12
  const tolerance = Math.max(6, medianH * 0.55)
  const rows = []
  for (const word of list.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const cy = word.y + word.h / 2
    let row = null
    for (const candidate of rows) {
      if (Math.abs(candidate.cy - cy) <= tolerance) { row = candidate; break }
    }
    if (!row) { row = { cy, words: [] }; rows.push(row) }
    row.words.push(word)
    row.cy = row.words.reduce((sum, w) => sum + w.y + w.h / 2, 0) / row.words.length
  }
  return rows
    .sort((a, b) => a.cy - b.cy)
    .map((row) => row.words.sort((a, b) => a.x - b.x).map((w) => w.t).join(' | '))
    .filter((line) => line.replace(/[|\s]/g, '').length > 0)
}

const ocrDebugPaths = []

function ocrImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([\s\S]+)$/i.exec(String(dataUrl || ''))
  if (!m) throw bad('图片格式不支持')
  const ext = /jpe?g/i.test(m[1]) ? '.jpg' : '.png'
  const stamp = Date.now() + '-' + Math.random().toString(16).slice(2, 8)
  const imgPath = join(tmpdir(), 'positions-ocr-' + stamp + ext)
  writeFileSync(imgPath, Buffer.from(m[2], 'base64'))
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const shippedScript = join(moduleDir, 'scripts', 'ocr.ps1')
  ocrDebugPaths.push(moduleDir + ' | exists=' + existsSync(shippedScript))
  let psPath = shippedScript
  if (!existsSync(shippedScript)) {
    psPath = join(tmpdir(), 'positions-ocr-' + stamp + '.ps1')
    writeFileSync(psPath, OCR_SCRIPT, 'utf8')
  }
  try {
    const psExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const outPath = join(tmpdir(), 'positions-ocr-' + stamp + '.txt')
    const result = spawnSync(psExe, ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-Path', imgPath, '-Out', outPath], {
      encoding: 'utf8',
      timeout: 60000,
      windowsHide: false
    })
    let raw = ''
    try {
      raw = readFileSync(outPath, 'utf8')
    } catch {
      raw = ''
    }
    try { unlinkSync(outPath) } catch { /* ignore */ }
    if (!raw.trim()) {
      throw new Error('OCR 没有输出：status=' + result.status + ' ' + String(result.stderr || '').slice(0, 160).replace(/\s+/g, ' '))
    }
    if (!raw.trim()) {
      throw new Error('OCR 没有输出：status=' + result.status + ' ' + String(result.stderr || '').slice(0, 160).replace(/\\s+/g, ' '))
    }
    let rowsText = []
    try {
      const parsed = JSON.parse(raw)
      if (parsed && parsed.error === 'NO_ENGINE') {
        const langs = Array.isArray(parsed.languages) && parsed.languages.length ? parsed.languages.join('、') : '无'
        throw new Error('这台电脑没有可用的 Windows OCR（已装语言：' + langs + '）。可在 Windows 设置里安装中文 OCR 语言包，或改用 Excel/CSV 导入。')
      }
      if (parsed && Array.isArray(parsed.words)) {
        rowsText = buildTableRows(parsed.words)
        if (rowsText.length) return rowsText
        return []
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('Windows OCR')) throw error
    }
    return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  } finally {
    try { unlinkSync(imgPath) } catch { /* ignore */ }
    if (psPath !== shippedScript) { try { unlinkSync(psPath) } catch { /* ignore */ } }
  }
}

async function fetchEastmoneyIndustries() {
  const url = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=200&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:90+t:2&fields=f12,f14,f8,f7'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' },
      signal: controller.signal
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const json = await res.json()
    const list = Array.isArray(json?.data?.diff) ? json.data.diff : []
    if (!list.length) throw new Error('东方财富返回空数据')
    return list.map((item) => ({
      code: str(item.f12),
      name: str(item.f14),
      turnover: Number(item.f8),
      amplitude: Number(item.f7)
    })).filter((x) => x.name)
  } finally {
    clearTimeout(timer)
  }
}

// 把我们的行业名对到东方财富板块名
const INDUSTRY_HINTS = {
  '证券': ['证券'],
  '汽车/新能源车': ['汽车整车', '乘用车', '汽车零部件', '新能源车'],
  '光伏': ['光伏设备'],
  '银行': ['银行'],
  '电力': ['电力行业', '电力'],
  '消费': ['食品饮料', '酿酒行业'],
  '石油': ['石油行业', '采掘行业'],
  '游戏': ['游戏', '传媒'],
  '房地产': ['房地产开发', '房地产服务'],
  '光学光电子': ['光学光电子', '半导体', '电子元件'],
  '国防军工': ['航天航空', '国防军工', '船舶制造'],
  'IT服务/工': ['软件开发', 'IT服务', '计算机设备']
}

function matchIndustryBoards(ourName, boards) {
  const hints = INDUSTRY_HINTS[ourName] || [ourName.replace(/\/.*$/, '')]
  return boards.filter((b) => hints.some((h) => b.name.includes(h) || h.includes(b.name)))
}

async function askHarnessText(ctx, prompt) {
  const llm = ctx.llm
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: '当前 Harness 没有可用的模型服务' }
  const sel = ctx.agentDefaultModel && typeof ctx.agentDefaultModel.currentSelection === 'function'
    ? ctx.agentDefaultModel.currentSelection()
    : null
  if (!sel || !sel.provider || !sel.model) return { ok: false, error: '当前会话没有默认模型' }
  const result = await llm.stream({
    provider: sel.provider,
    model: sel.model,
    sessionId: 'dsh-positions',
    temperature: 0,
    reasoningEffort: 'off',
    messages: [{
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: prompt }]
    }]
  })
  let text = ''
  if (typeof result === 'string') text = result
  else if (result && typeof result.text === 'string') text = result.text
  else if (result && typeof result[Symbol.asyncIterator] === 'function') {
    for await (const chunk of result) {
      if (typeof chunk === 'string') text += chunk
      else if (chunk && typeof chunk.text === 'string') text += chunk.text
      else if (chunk && typeof chunk.delta === 'string') text += chunk.delta
    }
  } else if (result && result.content) {
    const parts = Array.isArray(result.content) ? result.content : [result.content]
    text = parts.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('')
  }
  return { ok: true, text }
}

async function recognizeViaHarness(ctx, dataUrl, prompt) {
  const llm = ctx.llm
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: '当前 Harness 没有可用的模型服务' }
  const sel = ctx.agentDefaultModel && typeof ctx.agentDefaultModel.currentSelection === 'function'
    ? ctx.agentDefaultModel.currentSelection()
    : null
  if (!sel || !sel.provider || !sel.model) return { ok: false, error: '当前会话没有默认模型' }
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(dataUrl)
  if (!m) return { ok: false, error: '图片格式不对' }
  const bytes = Buffer.from(m[2], 'base64')
  let attachment = { mediaType: m[1], data: m[2] }
  const sink = ctx.attachments
  if (sink && typeof sink.saveImages === 'function') {
    const maxBytes = sink.imageLimits && sink.imageLimits.maxImageBytes
    if (typeof maxBytes === 'number' && bytes.length > maxBytes) {
      return { ok: false, error: '图片过大（上限 ' + maxBytes + ' 字节）' }
    }
    const refs = await sink.saveImages([{ data: bytes, mediaType: m[1] }])
    if (refs && refs[0]) attachment = refs[0]
  }
  const messages = [{
    role: 'user',
    source: { kind: 'user' },
    content: [
      { type: 'text', text: prompt },
      { type: 'image', attachment }
    ]
  }]
  const result = await llm.stream({
    provider: sel.provider,
    model: sel.model,
    sessionId: 'dsh-positions',
    temperature: 0,
    messages
  })
  let text = ''
  if (typeof result === 'string') text = result
  else if (result && typeof result.text === 'string') text = result.text
  else if (result && typeof result[Symbol.asyncIterator] === 'function') {
    const seen = []
    for await (const chunk of result) {
      if (typeof chunk === 'string') text += chunk
      else if (chunk) {
        if (typeof chunk.text === 'string') text += chunk.text
        else if (typeof chunk.delta === 'string' && String(chunk.type || '').includes('text')) text += chunk.delta
        if (seen.length < 8) seen.push(String(chunk.type || (chunk.constructor && chunk.constructor.name) || '?'))
      }
    }
    if (!text) text = 'DEBUG_CHUNKS:' + seen.join(',')
  } else if (result && result.content) {
    const parts = Array.isArray(result.content) ? result.content : [result.content]
    text = parts.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('')
  }
  if (!String(text || '').trim()) {
    return { ok: false, error: '模型收到图片但没有返回任何文字（可能是纯文本模型，读不了图）', empty: true }
  }
  return { ok: true, text }
}

const SIDE_TO_MINI = { '买入': '转入', '卖出': '转出', '分红': '收益' }
const SIDE_FROM_MINI = { '转入': '买入', '转出': '卖出', '收益': '分红' }

function lastQty(records) {
  let n = 0
  for (const r of records) {
    if (r.side === '买入' || r.side === '转入') n += Number(r.qty)
    else if (r.side === '卖出' || r.side === '转出') n -= Number(r.qty)
  }
  return n
}

function toMiniPayload(state) {
  const sids = new Map()
  const stocks = state.stocks.map((s, i) => {
    const sid = s.sid || 's' + (i + 1)
    sids.set(s.name, sid)
    const records = (s.records || []).map((r) => {
      if (r.side === '分红' || r.side === '红利税') {
        const amount = Number(r.amount || 0) * (r.side === '红利税' ? -1 : 1)
        return { date: r.date, side: '收益', price: amount, qty: 1 }
      }
      const out = { date: r.date, side: SIDE_TO_MINI[r.side] || r.side, price: Number(r.price), qty: Number(r.qty) }
      if (r.feeOverride !== undefined && r.feeOverride !== null) out.fee = Number(r.feeOverride)
      return out
    })
    const qty = lastQty(records)
    return {
      name: s.name,
      sid,
      group: s.group || '',
      marketValue: Number(((Number(s.price) || 0) * qty).toFixed(2)),
      dayPnl: Number(s.dayPnl) || 0,
      variant: s.variant || '',
      fields: s.fields && typeof s.fields === 'object' ? s.fields : {},
      records
    }
  })
  const notes = {}
  const archived = {}
  const calc = {}
  state.stocks.forEach((s) => {
    const sid = sids.get(s.name)
    if (s.note) notes[sid] = s.note
    if (s.archived) archived[sid] = true
    if (state.calc && state.calc[s.name]) calc[sid] = state.calc[s.name]
  })
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    holdings: {
      meta: { version: 1, updatedAt: new Date().toISOString().slice(0, 10), note: '持仓成本台导出' },
      feeRate: state.feeRate,
      stocks
    },
    theory: [],
    calc,
    notes,
    archived,
    feeRules: {
      list: (state.feeRules || []).map((r) => ({
        id: r.id,
        name: r.name,
        categories: (r.categories || []).map((c) => ({
          key: c.id,
          label: c.name,
          commissionRate: c.commissionRate,
          minCommission: c.minCommission,
          stampDutyRate: c.stampDutyRate,
          transferFeeRate: c.transferFeeRate,
          otherFixed: c.otherFixed
        }))
      })),
      activeId: state.activeFeeRule
    },
    columns: (state.columns || []).filter((c) => !c.builtin).map((c) => ({ key: c.key, label: c.label })),
    groups: Array.from(new Set(state.stocks.map((s) => s.group).filter(Boolean)))
  }
}

function fromMiniPayload(payload) {
  const stocks = payload.holdings.stocks.map((s, i) => {
    const records = (s.records || []).map((r) => {
      if (r.side === '收益') {
        const amount = Number(r.price) * (Number(r.qty) || 1)
        return amount < 0
          ? { date: r.date, side: '红利税', amount: Math.abs(amount) }
          : { date: r.date, side: '分红', amount: Math.abs(amount) }
      }
      const out = {
        date: r.date,
        side: SIDE_FROM_MINI[r.side] || r.side,
        price: Number(r.price),
        qty: Number(r.qty)
      }
      if (r.fee !== undefined) out.feeOverride = Number(r.fee)
      return out
    })
    const qty = lastQty(records)
    const price = qty > 0 ? Number(s.marketValue || 0) / qty : 0
    const sid = s.sid || 's' + (i + 1)
    return {
      raw: {
        name: s.name,
        group: s.group || '',
        price,
        dayPnl: Number(s.dayPnl) || 0,
        archived: !!(payload.archived && payload.archived[sid]),
        note: (payload.notes && payload.notes[sid]) || '',
        variant: s.variant || '',
        fields: s.fields && typeof s.fields === 'object' ? s.fields : {},
        records
      },
      sid
    }
  })
  const calc = {}
  for (const item of stocks) {
    if (payload.calc && payload.calc[item.sid]) calc[item.raw.name] = payload.calc[item.sid]
  }
  const feeRules = payload.feeRules && Array.isArray(payload.feeRules.list)
    ? payload.feeRules.list.map((r) => ({
        id: r.id,
        name: r.name,
        categories: (r.categories || []).map((c) => ({
          id: c.key || c.id,
          name: c.label || c.name,
          commissionRate: c.commissionRate,
          minCommission: c.minCommission,
          stampDutyRate: c.stampDutyRate,
          transferFeeRate: c.transferFeeRate,
          otherFixed: c.otherFixed
        }))
      }))
    : null
  const customColumns = Array.isArray(payload.columns)
    ? payload.columns.map((c) => ({ key: c.key, label: c.label, builtin: false }))
    : []
  return {
    stocks: stocks.map((item) => item.raw),
    feeRules,
    activeFeeRule: payload.feeRules ? payload.feeRules.activeId : undefined,
    customColumns,
    calc
  }
}

function bad(message) {
  const error = new Error(message)
  error.status = 400
  return error
}

/* -------------------------------------------------------------------- 理论库 */

const THEORY_TYPES = ['term', 'idea']
const INBOX_TAGS = ['term', 'idea', 'avoid']
const CARD_ACTIONS = ['buy', 'sell', 'wait']
const DB_FIELD_TYPES = ['text', 'number', 'date', 'enum', 'formula']
const DB_RULE_OPS = ['>', '>=', '<', '<=', '==', '!=']

/* 27 组合评价默认规则（2026-09-18 快照，来自用户 D:\dsh-gs\pingjiayemian 的 rules_core/rules_thresholds） */
const EVAL27_DEFAULT = {
  volume: { low: 0.8, mid: 3 },
  industries: [
    { name: '证券', aliases: ['券商', '证券行业'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 },
    { name: '汽车/新能源车', aliases: ['汽车', '新能源车', '整车', '锂电', '动力电池'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 },
    { name: '光伏', aliases: ['光伏设备'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 },
    { name: '银行', aliases: ['银行股'], turnLow: 1, turnMid: 3, ampLow: 1, ampMid: 3 },
    { name: '电力', aliases: ['电力行业', '公用事业'], turnLow: 1, turnMid: 3, ampLow: 2, ampMid: 3 },
    { name: '消费', aliases: ['大消费', '食品饮料'], turnLow: 1, turnMid: 3, ampLow: 2, ampMid: 3 },
    { name: '石油', aliases: ['石油石化', '能源'], turnLow: 1, turnMid: 3, ampLow: 2, ampMid: 4 },
    { name: '游戏', aliases: ['游戏板块', '传媒'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 3 },
    { name: '房地产', aliases: ['地产', '房地产开发'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 3 },
    { name: '光学光电子', aliases: ['半导体', '电子', '面板'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 },
    { name: '国防军工', aliases: ['军工', '国防'], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 },
    { name: 'IT服务/工', aliases: ['IT服务', '软件', '计算机', '信创'], turnLow: 3.5, turnMid: 7, ampLow: 2, ampMid: 3.5 },
    { name: '默认', aliases: [], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 }
  ],
  combos: [
    [1, '低', '低', '低', '僵尸股，无人问津', '⭐ 回避', 1],
    [2, '低', '低', '中', '无量空涨/跌', '⭐⭐ 观望', 2],
    [3, '低', '低', '高', '缩量剧烈震荡，高控盘股', '⭐⭐⭐ 警惕', 3],
    [4, '低', '中', '低', '缩量横盘，方向不明', '⭐⭐ 等待', 2],
    [5, '低', '中', '中', '缩量正常波动', '⭐⭐ 按趋势', 2],
    [6, '低', '中', '高', '缩量剧烈博弈，变盘前兆', '⭐⭐⭐ 关注', 3],
    [7, '低', '高', '低', '异常：高换手但量比低', '⭐⭐⭐⭐ 重点关注', 4],
    [8, '低', '高', '中', '高活跃度但缩量震荡', '⭐⭐⭐ 观察', 3],
    [9, '低', '高', '高', '高换手+高振幅但缩量', '⭐⭐⭐⭐ 警惕', 4],
    [10, '中', '低', '低', '温和放量但筹码不动', '⭐⭐ 观察', 2],
    [11, '中', '低', '中', '温和放量+中波动', '⭐⭐⭐ 可关注', 3],
    [12, '中', '低', '高', '少量筹码撬动大波动', '⭐⭐⭐ 控盘股特征', 3],
    [13, '中', '中', '低', '活跃但价格极稳', '⭐⭐ 机构控盘', 2],
    [14, '中', '中', '中', '正常交易状态', '⭐⭐ 基准参考', 2],
    [15, '中', '中', '高', '活跃+大波动，分歧加大', '⭐⭐⭐ 关注', 3],
    [16, '中', '高', '低', '高换手但低波动', '⭐⭐⭐ 平台换手', 3],
    [17, '中', '高', '中', '高活跃+中波动', '⭐⭐⭐ 趋势延续', 3],
    [18, '中', '高', '高', '放量+高换手+大波动', '⭐⭐⭐⭐⭐ 核心关注', 5],
    [19, '高', '低', '低', '异常：高量比但换手极低', '⭐⭐⭐⭐ 重点关注', 4],
    [20, '高', '低', '中', '放量但筹码交换少', '⭐⭐⭐ 观察', 3],
    [21, '高', '低', '高', '放量大波动但换手低', '⭐⭐⭐⭐ 警惕', 4],
    [22, '高', '中', '低', '放量但价格被压制', '⭐⭐⭐ 主力压制', 3],
    [23, '高', '中', '中', '放量+中波动，健康启动', '⭐⭐⭐⭐⭐ 核心关注', 5],
    [24, '高', '中', '高', '放量+大波动，多空激战', '⭐⭐⭐⭐⭐ 核心关注', 5],
    [25, '高', '高', '低', '天量但价格极稳', '⭐⭐⭐⭐ 异常', 4],
    [26, '高', '高', '中', '天量+中波动', '⭐⭐⭐⭐ 关注', 4],
    [27, '高', '高', '高', '三高：天量天价', '⭐⭐⭐⭐⭐ 核心关注', 5]
  ].map(([id, vol, turn, amp, meaning, value, score]) => ({ id, vol, turn, amp, meaning, value, score }))
}
const LOG_STAGES = ['突破期', '回踩期', '震荡期']
const EMOTIONS_BEFORE = ['冷静', 'FOMO', '恐慌', '犹豫']
const EMOTIONS_AFTER = ['踏实', '焦虑', '后悔']
const RULE_OPS = ['>', '>=', '<', '<=', '==', '!=']

function normalizeTheoryItem(raw) {
  if (!isObject(raw)) return null
  const title = str(raw.title).trim()
  if (!title) return null
  const type = THEORY_TYPES.includes(raw.type) ? raw.type : 'term'
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs.map((i) => ({
        key: str(i?.key).trim().slice(0, 40),
        label: str(i?.label).trim().slice(0, 40),
        kind: ['number', 'text'].includes(i?.kind) ? i.kind : 'number',
        unit: str(i?.unit).slice(0, 20)
      })).filter((i) => i.key && i.label).slice(0, 20)
    : []
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map((r) => ({
        when: Array.isArray(r?.when)
          ? r.when.map((c) => ({
              key: str(c?.key).trim().slice(0, 40),
              op: RULE_OPS.includes(c?.op) ? c.op : '>',
              value: isNaN(Number(c?.value)) ? str(c?.value).slice(0, 40) : Number(c.value)
            })).filter((c) => c.key).slice(0, 6)
          : [],
        output: str(r?.output).slice(0, 40)
      })).filter((r) => r.output).slice(0, 30)
    : []
  return {
    id: str(raw.id).trim() || 'th-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    type,
    title: title.slice(0, 80),
    body: str(raw.body).slice(0, 20000),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => str(t).trim()).filter(Boolean).slice(0, 12) : [],
    inputs,
    rules,
    otherwise: str(raw.otherwise).slice(0, 40),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

function normalizeInbox(raw) {
  if (!isObject(raw)) return null
  const text = str(raw.text).trim()
  if (!text) return null
  return {
    id: str(raw.id).trim() || 'in-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    text: text.slice(0, 2000),
    tag: INBOX_TAGS.includes(raw.tag) ? raw.tag : 'idea',
    convertedTo: ['card', 'standard'].includes(raw.convertedTo) ? raw.convertedTo : '',
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

function normalizeStandardSource(raw) {
  const src = isObject(raw) ? raw : {}
  return {
    mode: ['manual', 'import', 'ai', 'web'].includes(src.mode) ? src.mode : 'manual',
    note: str(src.note).slice(0, 200),
    url: str(src.url).slice(0, 300),
    updatedAt: str(src.updatedAt)
  }
}

function normalizeStandard(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  const kind = ['text', 'band', 'combo'].includes(raw.kind) ? raw.kind : 'text'
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs.map((i) => ({
        key: str(i?.key).trim().slice(0, 20),
        label: str(i?.label).trim().slice(0, 20),
        type: ['number', 'text', 'enum', 'standard'].includes(i?.type) ? i.type : 'number',
        ref: str(i?.ref).trim().slice(0, 40),
        refOutput: str(i?.refOutput).trim().slice(0, 20)
      })).filter((i) => i.key).slice(0, 10)
    : []
  const outputs = Array.isArray(raw.outputs)
    ? raw.outputs.map((o) => ({
        key: str(o?.key).trim().slice(0, 20),
        label: str(o?.label).trim().slice(0, 20),
        type: ['text', 'number', 'enum'].includes(o?.type) ? o.type : 'text',
        options: Array.isArray(o?.options) ? o.options.map((x) => str(x).trim()).filter(Boolean).slice(0, 20) : []
      })).filter((o) => o.key).slice(0, 10)
    : []
  return {
    id: str(raw.id).trim() || 'std-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    name: name.slice(0, 60),
    tag: str(raw.tag).slice(0, 20),
    kind,
    logic: str(raw.logic).slice(0, 1000),
    output: str(raw.output).slice(0, 60),
    content: str(raw.content).slice(0, 1000),
    note: str(raw.note).slice(0, 500),
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    effectiveFrom: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.effectiveFrom)) ? str(raw.effectiveFrom) : '',
    versionHistory: Array.isArray(raw.versionHistory)
      ? raw.versionHistory.map((v) => ({
          version: Math.max(1, Math.round(Number(v?.version) || 1)),
          effectiveFrom: /^\d{4}-\d{2}-\d{2}$/.test(str(v?.effectiveFrom)) ? str(v.effectiveFrom) : '',
          changedAt: str(v?.changedAt)
        })).slice(-20)
      : [],
    updatedAt: str(raw.updatedAt),
    inputs,
    outputs,
    source: normalizeStandardSource(raw.source),
    engine: normalizeStandardEngine(raw.engine, kind),
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

function standardFingerprint(std) {
  return JSON.stringify({
    name: std.name,
    tag: std.tag,
    kind: std.kind,
    logic: std.logic,
    output: std.output,
    content: std.content,
    note: std.note,
    inputs: std.inputs,
    outputs: std.outputs,
    engine: std.engine
  })
}

function upsertStandard(state, std) {
  const index = state.standards.findIndex((s) => s.id === std.id)
  if (index < 0) {
    state.standards.push(Object.assign({}, std, {
      version: 1,
      effectiveFrom: std.effectiveFrom || new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString(),
      versionHistory: [{ version: 1, effectiveFrom: std.effectiveFrom || new Date().toISOString().slice(0, 10), changedAt: new Date().toISOString() }]
    }))
    return state
  }
  const prev = state.standards[index]
  const changed = standardFingerprint(prev) !== standardFingerprint(std)
  if (!changed) {
    state.standards[index] = Object.assign({}, std, {
      version: Math.max(1, Number(prev.version) || 1),
      effectiveFrom: prev.effectiveFrom,
      updatedAt: prev.updatedAt,
      versionHistory: prev.versionHistory
    })
    return state
  }
  const version = Math.max(1, Number(prev.version) || 1) + 1
  const effectiveFrom = std.effectiveFrom || new Date().toISOString().slice(0, 10)
  state.standards[index] = Object.assign({}, std, {
    version,
    effectiveFrom,
    updatedAt: new Date().toISOString(),
    versionHistory: ((prev.versionHistory || []).concat([{ version, effectiveFrom, changedAt: new Date().toISOString() }])).slice(-20)
  })
  return state
}

function normalizeStandardEngine(raw, kind) {
  const src = isObject(raw) ? raw : {}
  const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
  if (kind === 'band') {
    const mode = src.mode === 'industry' ? 'industry' : 'constant'
    const industries = Array.isArray(src.industries)
      ? src.industries.map((i) => ({
          name: str(i?.name).trim().slice(0, 20),
          low: num(i?.low, 3),
          mid: num(i?.mid, 7)
        })).filter((i) => i.name).slice(0, 80)
      : []
    return {
      mode,
      thresholds: { low: num(src?.thresholds?.low, 0.8), mid: num(src?.thresholds?.mid, 3) },
      industries,
      industryInput: str(src.industryInput).slice(0, 20) || 'industry'
    }
  }
  if (kind === 'combo') {
    const combos = Array.isArray(src.combos)
      ? src.combos.map((c) => ({
          id: num(c?.id, 0),
          vol: ['低', '中', '高'].includes(c?.vol) ? c.vol : '',
          turn: ['低', '中', '高'].includes(c?.turn) ? c.turn : '',
          amp: ['低', '中', '高'].includes(c?.amp) ? c.amp : '',
          meaning: str(c?.meaning).slice(0, 100),
          value: str(c?.value).slice(0, 40),
          score: num(c?.score, 1)
        })).filter((c) => c.vol && c.turn && c.amp).slice(0, 27)
      : []
    return { combos }
  }
  return {}
}

const STD_IDS = {
  bandVol: 'std-band-vol',
  bandTurn: 'std-band-turn',
  bandAmp: 'std-band-amp',
  combo: 'std-27'
}
const BAND_INPUT = {
  vol: { key: 'vol', label: '量比', type: 'number' },
  turn: { key: 'turn', label: '换手率', type: 'number' },
  amp: { key: 'amp', label: '振幅', type: 'number' }
}
const INDUSTRY_INPUT = { key: 'industry', label: '行业', type: 'enum' }

function makeBandStandard(id, name, metric, mode, eval27) {
  const inputs = mode === 'industry' ? [BAND_INPUT[metric], INDUSTRY_INPUT] : [BAND_INPUT[metric]]
  const industries = mode === 'industry'
    ? eval27.industries.map((i) => ({
        name: i.name,
        low: metric === 'turn' ? i.turnLow : i.ampLow,
        mid: metric === 'turn' ? i.turnMid : i.ampMid
      }))
    : []
  return {
    id,
    name,
    tag: '27组合',
    kind: 'band',
    logic: '',
    output: metric === 'vol' ? '量比档' : metric === 'turn' ? '换手档' : '振幅档',
    content: mode === 'industry' ? '按行业阈值分档' : '全行业统一阈值',
    note: '',
    inputs,
    outputs: [{ key: 'band', label: '档位', type: 'enum', options: ['低', '中', '高'] }],
    source: { mode: 'manual', note: '', url: '', updatedAt: '' },
    engine: {
      mode,
      thresholds: mode === 'constant' ? { low: eval27.volume.low, mid: eval27.volume.mid } : { low: 0, mid: 0 },
      industries,
      industryInput: 'industry'
    },
    createdAt: new Date().toISOString()
  }
}

function makeComboStandard(eval27) {
  return {
    id: STD_IDS.combo,
    name: '27组合评价',
    tag: '27组合',
    kind: 'combo',
    logic: '量比档 × 换手档 × 振幅档 → 27 组合',
    output: '组合编号 / 市场含义 / 实战价值 / 优先级',
    content: '',
    note: '',
    inputs: [
      { key: 'volBand', label: '量比档', type: 'standard', ref: STD_IDS.bandVol, refOutput: 'band' },
      { key: 'turnBand', label: '换手档', type: 'standard', ref: STD_IDS.bandTurn, refOutput: 'band' },
      { key: 'ampBand', label: '振幅档', type: 'standard', ref: STD_IDS.bandAmp, refOutput: 'band' }
    ],
    outputs: [
      { key: 'id', label: '组合编号', type: 'number', options: [] },
      { key: 'meaning', label: '市场含义', type: 'text', options: [] },
      { key: 'value', label: '实战价值', type: 'text', options: [] },
      { key: 'score', label: '优先级', type: 'number', options: [] }
    ],
    engine: { combos: eval27.combos },
    source: { mode: 'manual', note: '', url: '', updatedAt: '' },
    createdAt: new Date().toISOString()
  }
}

function ensureBuiltinStandards(list, eval27) {
  if (!list.some((s) => s.id === STD_IDS.bandVol)) list.unshift(makeBandStandard(STD_IDS.bandVol, '量比档', 'vol', 'constant', eval27))
  if (!list.some((s) => s.id === STD_IDS.bandTurn)) list.unshift(makeBandStandard(STD_IDS.bandTurn, '换手档', 'turn', 'industry', eval27))
  if (!list.some((s) => s.id === STD_IDS.bandAmp)) list.unshift(makeBandStandard(STD_IDS.bandAmp, '振幅档', 'amp', 'industry', eval27))
  if (!list.some((s) => s.id === STD_IDS.combo)) list.push(makeComboStandard(eval27))
  return list
}

function eval27FromStandards(standards) {
  const vol = standards.find((s) => s.id === STD_IDS.bandVol)
  const turn = standards.find((s) => s.id === STD_IDS.bandTurn)
  const amp = standards.find((s) => s.id === STD_IDS.bandAmp)
  const combo = standards.find((s) => s.id === STD_IDS.combo)
  const ampByName = new Map(((amp && amp.engine.industries) || []).map((i) => [i.name, i]))
  const industries = ((turn && turn.engine.industries) || []).map((i) => {
    const a = ampByName.get(i.name) || { low: 2, mid: 4 }
    return { name: i.name, aliases: [], turnLow: i.low, turnMid: i.mid, ampLow: a.low, ampMid: a.mid }
  })
  return {
    volume: (vol && vol.engine.thresholds) || { low: 0.8, mid: 3 },
    industries: industries.length ? industries : EVAL27_DEFAULT.industries.map((i) => Object.assign({}, i)),
    combos: combo && combo.engine.combos.length === 27 ? combo.engine.combos : EVAL27_DEFAULT.combos.map((c) => Object.assign({}, c))
  }
}

function applyEval27ToStandards(standards, rules) {
  ensureBuiltinStandards(standards, rules)
  const vol = standards.find((s) => s.id === STD_IDS.bandVol)
  const turn = standards.find((s) => s.id === STD_IDS.bandTurn)
  const amp = standards.find((s) => s.id === STD_IDS.bandAmp)
  const combo = standards.find((s) => s.id === STD_IDS.combo)
  vol.engine.thresholds = { low: rules.volume.low, mid: rules.volume.mid }
  vol.engine.mode = 'constant'
  turn.engine.mode = 'industry'
  amp.engine.mode = 'industry'
  turn.engine.industries = rules.industries.map((i) => ({ name: i.name, low: i.turnLow, mid: i.turnMid }))
  amp.engine.industries = rules.industries.map((i) => ({ name: i.name, low: i.ampLow, mid: i.ampMid }))
  combo.engine.combos = rules.combos.map((c) => Object.assign({}, c))
  return standards
}

function computeStandardValue(standards, id, values, seen) {
  const std = (standards || []).find((s) => s.id === id)
  if (!std) return {}
  const guard = seen || []
  if (guard.includes(id)) return {}
  const ctx = Object.assign({}, values)
  for (const input of std.inputs || []) {
    if (input.type === 'standard' && input.ref) {
      const sub = computeStandardValue(standards, input.ref, values, guard.concat(id))
      ctx[input.key] = sub[input.refOutput] !== undefined ? sub[input.refOutput] : (sub.band !== undefined ? sub.band : '')
    }
  }
  if (std.kind === 'band') {
    const first = (std.inputs || []).find((i) => i.type !== 'standard') || { key: '' }
    const n = values[first.key] === undefined || values[first.key] === '' ? NaN : Number(values[first.key])
    const engine = std.engine || {}
    let low = 0.8
    let mid = 3
    if (engine.mode === 'industry') {
      const name = values[engine.industryInput || 'industry']
      const list = engine.industries || []
      const hit = list.find((i) => i.name === name) || list.find((i) => i.name === '默认')
      if (hit) { low = Number(hit.low); mid = Number(hit.mid) }
    } else if (engine.thresholds) {
      low = Number(engine.thresholds.low)
      mid = Number(engine.thresholds.mid)
    }
    const band = !Number.isFinite(n) ? '' : n <= low ? '低' : n <= mid ? '中' : '高'
    return { band }
  }
  if (std.kind === 'combo') {
    const c = ((std.engine || {}).combos || []).find((x) => x.vol === ctx.volBand && x.turn === ctx.turnBand && x.amp === ctx.ampBand)
    return c ? { id: c.id, meaning: c.meaning, value: c.value, score: c.score } : {}
  }
  return {}
}

function normalizeCard(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  return {
    id: str(raw.id).trim() || 'card-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    name: name.slice(0, 60),
    tag: str(raw.tag).trim().slice(0, 20),
    action: CARD_ACTIONS.includes(raw.action) ? raw.action : 'wait',
    ifText: str(raw.ifText).slice(0, 500),
    thenText: str(raw.thenText).slice(0, 500),
    elseText: str(raw.elseText).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

function normalizeLog(raw) {
  if (!isObject(raw)) return null
  const symbol = str(raw.symbol).trim()
  const cardId = str(raw.cardId).trim()
  if (!symbol || !cardId) return null
  const date = str(raw.date) || str(raw.startDate)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  return {
    id: str(raw.id).trim() || 'log-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    date,
    symbol: symbol.slice(0, 40),
    stage: LOG_STAGES.includes(raw.stage) ? raw.stage : LOG_STAGES[0],
    cardId,
    entryReason: str(raw.entryReason).slice(0, 500),
    emotionBefore: EMOTIONS_BEFORE.includes(raw.emotionBefore) ? raw.emotionBefore : EMOTIONS_BEFORE[0],
    emotionAfter: EMOTIONS_AFTER.includes(raw.emotionAfter) ? raw.emotionAfter : EMOTIONS_AFTER[0],
    planned: raw.planned === true,
    deviation: str(raw.deviation).slice(0, 500),
    pnl: Number.isFinite(Number(raw.pnl)) ? Number(raw.pnl) : 0,
    pnlRatio: Number.isFinite(Number(raw.pnlRatio)) ? Number(raw.pnlRatio) : 0,
    maxDrawdown: Number.isFinite(Number(raw.maxDrawdown)) ? Number(raw.maxDrawdown) : 0,
    review: str(raw.review).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

function normalizeEval27(raw) {
  const data = isObject(raw) ? raw : {}
  const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
  const volume = isObject(data.volume) ? data.volume : {}
  const low = num(volume.low, EVAL27_DEFAULT.volume.low)
  const mid = num(volume.mid, EVAL27_DEFAULT.volume.mid)
  const volumeOut = { low: low > 0 ? low : EVAL27_DEFAULT.volume.low, mid: mid > low ? mid : EVAL27_DEFAULT.volume.mid }

  const industries = []
  const list = Array.isArray(data.industries) ? data.industries : []
  for (const item of list) {
    if (!isObject(item)) continue
    const name = str(item.name).trim()
    if (!name) continue
    industries.push({
      name: name.slice(0, 20),
      aliases: Array.isArray(item.aliases) ? item.aliases.map((a) => str(a).trim()).filter(Boolean).slice(0, 10) : [],
      turnLow: num(item.turnLow, 3),
      turnMid: num(item.turnMid, 7),
      ampLow: num(item.ampLow, 2),
      ampMid: num(item.ampMid, 4)
    })
    if (industries.length >= 30) break
  }
  // 首次使用（没有任何行业）时给全套默认阈值；有内容则不覆盖用户数据
  if (!industries.length) {
    for (const ind of EVAL27_DEFAULT.industries) industries.push(Object.assign({}, ind, { aliases: ind.aliases.slice() }))
  }
  if (!industries.some((i) => i.name === '默认')) {
    industries.push({ name: '默认', aliases: [], turnLow: 3, turnMid: 7, ampLow: 2, ampMid: 4 })
  }

  const combos = []
  const rawCombos = Array.isArray(data.combos) ? data.combos : []
  for (const c of rawCombos) {
    if (!isObject(c)) continue
    const vol = ['低', '中', '高'].includes(c.vol) ? c.vol : ''
    const turn = ['低', '中', '高'].includes(c.turn) ? c.turn : ''
    const amp = ['低', '中', '高'].includes(c.amp) ? c.amp : ''
    if (!vol || !turn || !amp) continue
    combos.push({
      id: num(c.id, combos.length + 1),
      vol,
      turn,
      amp,
      meaning: str(c.meaning).slice(0, 100),
      value: str(c.value).slice(0, 40),
      score: num(c.score, 1)
    })
    if (combos.length >= 27) break
  }

  return {
    volume: volumeOut,
    industries,
    combos: combos.length === 27 ? combos : EVAL27_DEFAULT.combos.map((c) => Object.assign({}, c))
  }
}

function normalizeDatasetField(raw, index) {
  if (!isObject(raw)) return null
  const label = str(raw.label).trim()
  if (!label) return null
  const type = DB_FIELD_TYPES.includes(raw.type) ? raw.type : 'text'
  const options = Array.isArray(raw.options)
    ? raw.options.map((o) => str(o).trim()).filter(Boolean).slice(0, 20)
    : []
  return {
    key: str(raw.key).trim().slice(0, 30) || 'f' + (index + 1),
    label: label.slice(0, 30),
    type,
    unit: str(raw.unit).slice(0, 10),
    options: type === 'enum' ? options : [],
    params: isObject(raw.params) ? raw.params : {}
  }
}

let rowSeq = 0
function newRowId() {
  rowSeq = (rowSeq + 1) % 1e9
  return 'row-' + Date.now().toString(36) + '-' + rowSeq.toString(36) + '-' + Math.random().toString(36).slice(2, 5)
}

function normalizeDatasetRow(raw, fields) {
  if (!isObject(raw)) return null
  const source = isObject(raw.values) ? raw.values : {}
  const values = {}
  for (const f of fields) {
    const v = source[f.key]
    if (v === undefined || v === null || v === '') continue
    if (f.type === 'number') {
      const n = Number(v)
      if (Number.isFinite(n)) values[f.key] = n
      continue
    }
    values[f.key] = str(v).slice(0, 200)
  }
  const tags = Array.isArray(raw.tags) ? raw.tags.map((t) => str(t).trim()).filter(Boolean).slice(0, 10) : []
  const date = str(raw.date).trim()
  return {
    id: str(raw.id).trim() || newRowId(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    values,
    tags,
    updatedAt: new Date().toISOString()
  }
}

function normalizeDerived(raw, index, fields) {
  if (!isObject(raw)) return null
  const label = str(raw.label).trim()
  if (!label) return null
  const known = new Set(fields.map((f) => f.key))
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map((r) => ({
        when: Array.isArray(r?.when)
          ? r.when
              .filter((c) => isObject(c) && known.has(str(c.key).trim()))
              .map((c) => ({
                key: str(c.key).trim(),
                op: DB_RULE_OPS.includes(c.op) ? c.op : '>',
                value: isNaN(Number(c.value)) ? str(c.value).slice(0, 40) : Number(c.value)
              }))
              .slice(0, 4)
          : [],
        output: str(r?.output).slice(0, 40)
      })).filter((r) => r.output && r.when.length).slice(0, 20)
    : []
  return {
    key: str(raw.key).trim().slice(0, 30) || 'd' + (index + 1),
    label: label.slice(0, 30),
    rules,
    otherwise: str(raw.otherwise).slice(0, 40)
  }
}

function normalizeDataset(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  const parsed = Array.isArray(raw.fields)
    ? raw.fields.map((f, i) => normalizeDatasetField(f, i)).filter(Boolean).slice(0, 20)
    : []
  const seen = new Set()
  const fields = parsed.map((f, i) => {
    let key = f.key
    while (seen.has(key)) key = key + '_' + (i + 1)
    seen.add(key)
    return Object.assign({}, f, { key })
  })
  const rows = Array.isArray(raw.rows)
    ? raw.rows.map((r) => normalizeDatasetRow(r, fields)).filter(Boolean).slice(0, 200000)
    : []
  const parsedDerived = Array.isArray(raw.derived)
    ? raw.derived.map((d, i) => normalizeDerived(d, i, fields)).filter(Boolean).slice(0, 10)
    : []
  const dSeen = new Set()
  const derived = parsedDerived.map((d, i) => {
    let key = d.key
    while (dSeen.has(key) || seen.has(key)) key = key + '_d' + (i + 1)
    dSeen.add(key)
    return Object.assign({}, d, { key })
  })
  return {
    id: str(raw.id).trim() || 'ds-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    kind: raw.kind === 'eval27' ? 'eval27' : (raw.kind === 'standard' ? 'standard' : 'table'),
    standardId: str(raw.standardId).trim().slice(0, 40) || (raw.kind === 'eval27' ? STD_IDS.combo : ''),
    inputMap: isObject(raw.inputMap)
      ? Object.keys(raw.inputMap).reduce((acc, key) => {
          const value = str(raw.inputMap[key]).trim()
          if (key && value) acc[key.slice(0, 20)] = value.slice(0, 20)
          return acc
        }, {})
      : {},
    name: name.slice(0, 60),
    note: str(raw.note).slice(0, 500),
    rules: Array.isArray(raw.rules)
      ? raw.rules.filter(isObject).map((r, i) => ({
          id: str(r.id).trim().slice(0, 40) || 'rule-' + (i + 1),
          name: str(r.name).trim().slice(0, 40),
          description: str(r.description).slice(0, 800),
          logic: str(r.logic).slice(0, 4000),
          createdAt: str(r.createdAt)
        })).filter((r) => r.name).slice(0, 20)
      : [],
    fields,
    derived,
    fileSource: normalizeFileSource(raw.fileSource),
    rowCount: Math.max(0, Math.round(num(raw.rowCount, rows.length))),
    rows,
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

function normalizeTheoryStore(raw) {
  const data = isObject(raw) ? raw : {}
  const items = Array.isArray(data.items) ? data.items.map(normalizeTheoryItem).filter(Boolean) : []
  const values = {}
  if (isObject(data.values)) {
    for (const sid of Object.keys(data.values)) {
      const byStock = data.values[sid]
      if (!isObject(byStock)) continue
      values[sid] = {}
      for (const stock of Object.keys(byStock)) {
        const vals = byStock[stock]
        if (!isObject(vals)) continue
        values[sid][stock] = {}
        for (const key of Object.keys(vals)) {
          const v = vals[key]
          if (typeof v === 'number' || typeof v === 'string') values[sid][stock][key] = v
        }
      }
    }
  }
  const inbox = Array.isArray(data.inbox) ? data.inbox.map(normalizeInbox).filter(Boolean) : []
  const legacyEval = normalizeEval27(data.eval27)
  const standards = Array.isArray(data.standards) ? data.standards.map(normalizeStandard).filter(Boolean) : []
  ensureBuiltinStandards(standards, legacyEval)
  for (let i = 0; i < standards.length; i++) standards[i] = normalizeStandard(standards[i])
  const cards = Array.isArray(data.cards) ? data.cards.map(normalizeCard).filter(Boolean) : []
  const logs = Array.isArray(data.logs) ? data.logs.map(normalizeLog).filter(Boolean) : []
  const datasets = Array.isArray(data.datasets) ? data.datasets.map(normalizeDataset).filter(Boolean) : []
  const chat = Array.isArray(data.chat)
    ? data.chat.map((m) => ({
        role: m?.role === 'assistant' ? 'assistant' : 'user',
        text: str(m?.text).slice(0, 4000),
        at: str(m?.at)
      })).filter((m) => m.text).slice(-100)
    : []
  const eval27 = eval27FromStandards(standards)
  const backtests = Array.isArray(data.backtests)
    ? data.backtests.filter(isObject).slice(0, 20).map((run) => ({
        id: str(run.id),
        at: str(run.at),
        mode: str(run.mode) === 'card' ? 'card' : 'standard',
        cardId: str(run.cardId),
        cardName: str(run.cardName),
        standardId: str(run.standardId),
        standardName: str(run.standardName),
        standardVersion: Math.max(1, Math.round(num(run.standardVersion, 1))),
        datasetId: str(run.datasetId),
        datasetName: str(run.datasetName),
        rows: Math.max(0, Math.round(num(run.rows, 0))),
        holdDays: Math.max(1, Math.round(num(run.holdDays, 5))),
        direction: str(run.direction) === 'sell' ? 'sell' : 'buy',
        priceField: str(run.priceField),
        conditions: Array.isArray(run.conditions) ? run.conditions.filter(isObject) : [],
        mapping: isObject(run.mapping) ? run.mapping : {},
        summary: isObject(run.summary) ? run.summary : {},
        sample: Array.isArray(run.sample) ? run.sample.slice(0, 50) : []
      }))
    : []
  return { version: 6, items, values, inbox, standards, cards, logs, datasets, chat, eval27, backtests }
}

/* -------------------------------------------------------------------- HTTP */

function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  })
  res.end(body)
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function readJson(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        const error = new Error('请求体过大')
        error.status = 413
        rejectPromise(error)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const error = new Error('请求体不是合法 JSON')
        error.status = 400
        rejectPromise(error)
      }
    })
    req.on('error', rejectPromise)
  })
}

export function apply(ctx, config) {
  const dataDir = resolveDataDir(config)
  const stateFile = join(dataDir, 'state.json')
  const dataFolder = join(dataDir, 'data')
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(dataFolder, { recursive: true })

  function load() {
    try {
      return normalizeState(JSON.parse(readFileSync(stateFile, 'utf8')))
    } catch {
      const initial = normalizeState(seed)
      persist(initial)
      return initial
    }
  }

  function persist(state) {
    const tmp = stateFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    renameSync(tmp, stateFile)
  }

  let state = load()

  function publishedInputs(ds, row) {
    const values = row.values || {}
    if (ds.kind === 'eval27') {
      return { vol: values.f_vol, turn: values.f_turn, amp: values.f_amp, industry: values.f_industry }
    }
    const map = ds.inputMap || {}
    const out = {}
    for (const key of Object.keys(map)) out[key] = values[map[key]]
    return out
  }

  function matchStockField(ds) {
    const fields = ds.fields || []
    const hit = fields.find((f) => f.label === '股票' || f.key === 'f_stock')
    return hit ? hit.key : (fields[0] ? fields[0].key : '')
  }

  function buildPublishedValues() {
    const cols = (state.columns || []).filter((c) => c.source && c.source.kind === 'standard')
    const out = {}
    if (!cols.length) return out
    const datasets = dbLoadDatasets()
    const todayStr = new Date().toISOString().slice(0, 10)
    for (const stock of state.stocks || []) {
      const values = {}
      for (const col of cols) {
        const candidates = datasets.filter((d) => {
          if (col.source.datasetId) return d.id === col.source.datasetId
          return Boolean(col.source.standardId) && d.standardId === col.source.standardId
        })
        for (const ds of candidates) {
          const matchField = col.source.matchField && (ds.fields || []).some((f) => f.key === col.source.matchField)
            ? col.source.matchField
            : matchStockField(ds)
          if (!matchField) continue
          const rows = (ds.rows || []).filter((r) => {
            const key = String((r.values || {})[matchField] || '').trim()
            return key === stock.name && (!r.date || r.date <= todayStr)
          })
          if (!rows.length) continue
          const row = rows.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0]
          const result = computeStandardValue(theory.standards, ds.standardId, publishedInputs(ds, row))
          const value = result[col.source.output]
          if (value !== undefined && value !== '') { values[col.key] = value; break }
        }
      }
      if (Object.keys(values).length) out[stock.name] = values
    }
    return out
  }

  async function handler(req, res) {
    if (!sameOrigin(req)) {
      send(res, 403, { ok: false, error: '跨站请求被拒绝' })
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE.length) || '/'

    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        const published = buildPublishedValues()
        const stocks = state.stocks.map((s) => Object.assign({}, s, { published: published[s.name] || {} }))
        send(res, 200, { ok: true, dataDir, state: Object.assign({}, state, { stocks }) })
        return
      }

      if (req.method === 'GET' && suffix === '/export-json') {
        send(res, 200, { ok: true, payload: toMiniPayload(state) })
        return
      }

      if (req.method === 'POST' && suffix === '/import-json') {
        const body = await readJson(req)
        const payload = body && body.data
        if (!isObject(payload)) { send(res, 400, { ok: false, error: '内容不是合法 JSON 对象' }); return }

        let converted
        if (isObject(payload.holdings) && Array.isArray(payload.holdings.stocks)) {
          converted = fromMiniPayload(payload)
        } else if (Array.isArray(payload.stocks)) {
          const normalized = normalizeState(Object.assign({}, state, payload))
          converted = {
            stocks: normalized.stocks,
            feeRules: normalized.feeRules,
            activeFeeRule: normalized.activeFeeRule,
            customColumns: normalized.columns.filter((c) => !c.builtin),
            calc: normalized.calc
          }
        } else {
          send(res, 400, { ok: false, error: '认不出这个 JSON：既不是小程序导出，也不是插件备份' })
          return
        }

        try {
          writeFileSync(stateFile + '.backup-' + Date.now() + '.json', JSON.stringify(state, null, 2), 'utf8')
        } catch { /* 备份失败不阻塞 */ }

        const next = normalizeState({
          feeRate: state.feeRate,
          tags: state.tags,
          activeTags: state.activeTags,
          charts: state.charts,
          vision: state.vision,
          columns: state.columns.filter((c) => c.builtin).concat(converted.customColumns || []),
          feeRules: converted.feeRules || state.feeRules,
          activeFeeRule: converted.activeFeeRule,
          calc: converted.calc || {},
          stocks: converted.stocks
        })
        state = next
        persist(state)
        send(res, 200, { ok: true, state })
        return
      }

      if (req.method === 'POST' && suffix === '/parse-xlsx') {
        const body = await readJson(req)
        const data = str(body?.data)
        if (!data) { send(res, 400, { ok: false, error: '缺少文件内容' }); return }
        const buf = Buffer.from(data, 'base64')
        if (buf.length > 8 * 1024 * 1024) { send(res, 413, { ok: false, error: '文件过大（上限 8MB）' }); return }
        const lines = parseXlsx(buf)
        send(res, 200, { ok: true, lines })
        return
      }

      if (req.method === 'POST' && suffix === '/recognize') {
        const body = await readJson(req)
        const vision = state.vision || {}
        if (vision.enabled !== true) {
          send(res, 400, { ok: false, error: '截图识别需要联网，请先打开「联网识别」开关' })
          return
        }
        const image = str(body?.image)
        if (!image.startsWith('data:image/')) { send(res, 400, { ok: false, error: '图片格式不对' }); return }
        if (image.length > 6 * 1024 * 1024) { send(res, 413, { ok: false, error: '图片过大（上限 6MB）' }); return }

        const prompt = [
          '你是股票成交记录提取器。从图片中提取所有成交记录，输出严格 JSON 数组，不要任何解释。',
          '每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红）、price（数字）、qty（数字）、name（股票名称，没有就空字符串）。',
          '如果图片里没有日期，date 用 ' + new Date().toISOString().slice(0, 10) + '。无法识别的行直接跳过。'
        ].join('\n')

        let rows = []
        let source = 'harness'
        let harnessError = ''
        let harnessText = ''

        // 1) 先用 Windows 本地 OCR 把图转文字，再让文本模型整理（不需要视觉模型）
        let ocrLines = []
        let ocrError = ''
        let ocrTextOut = ''
        const skipOcr = body?.skipOcr === true
        try {
          if (!skipOcr) ocrLines = ocrImage(image)
        } catch (error) {
          ocrError = String(error?.message || error)
          harnessError = '本地 OCR 失败：' + ocrError
        }
        if (ocrLines.length) {
          const cleaned = ocrLines.map((line) => line
            .replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
            .replace(/：/g, ':')
            .replace(/\s+/g, ' ')
            .trim()).filter(Boolean)
          const ocrPrompt = [
            '你是成交记录提取器。下面是从券商 App 截图 OCR 出来的文字，顺序按位置，可能缺列或不完整。',
            '只输出一个 JSON 数组，不要解释、不要 Markdown、不要任何多余文字。',
            '每项格式：{"date":"YYYY-MM-DD","time":"HH:MM:SS","side":"买入/卖出/分红","price":数字,"qty":数字,"name":"股票名"}',
            'time 是成交时间，图片里有就填（如 09:35:12），没有就给空字符串；没有日期就用 ' + new Date().toISOString().slice(0, 10) + '；判断不了的行跳过；一条都没有就输出 []。',
            'OCR 文字：',
            cleaned.join('\n')
          ].join('\n')
          try {
            const viaText = await askHarnessText(ctx, ocrPrompt)
            if (viaText.ok) {
              harnessText = String(viaText.text || '')
              ocrTextOut = harnessText
              const match = harnessText.match(/\[[\s\S]*\]/)
              if (match) {
                try { rows = JSON.parse(match[0]) } catch { rows = [] }
              }
              if (!Array.isArray(rows)) rows = []
              if (rows.length) source = 'ocr'
            } else {
              harnessError = viaText.error || '模型不可用'
            }
          } catch (error) {
            harnessError = error?.message || String(error)
          }
        }

        // 2) OCR 没结果时，回退到视觉模型
        if (rows.length === 0) try {
          const viaHarness = await recognizeViaHarness(ctx, image, prompt)
          if (viaHarness.ok) {
            harnessText = String(viaHarness.text || '')
            const match = harnessText.match(/\[[\s\S]*\]/)
            if (match) {
              try { rows = JSON.parse(match[0]) } catch { rows = [] }
            }
            if (!Array.isArray(rows)) rows = []
          } else {
            harnessError = viaHarness.error || 'Harness 模型不可用'
          }
        } catch (error) {
          harnessError = error?.message || String(error)
        }

        if (rows.length === 0 && vision.apiKey && vision.baseUrl && vision.model) {
          const endpoint = vision.baseUrl.replace(/\/+$/, '') + '/chat/completions'
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + vision.apiKey },
            body: JSON.stringify({
              model: vision.model,
              temperature: 0,
              messages: [
                { role: 'system', content: prompt },
                { role: 'user', content: [
                  { type: 'text', text: '提取这些成交记录' },
                  { type: 'image_url', image_url: { url: image } }
                ] }
              ]
            })
          })
          const text = await response.text()
          if (response.ok) {
            try {
              const json = JSON.parse(text)
              const content = json.choices?.[0]?.message?.content ?? ''
              const match = String(content).match(/\[[\s\S]*\]/)
              if (match) rows = JSON.parse(match[0])
              if (!Array.isArray(rows)) rows = []
              source = 'endpoint'
            } catch {
              send(res, 502, { ok: false, error: '接口返回的不是 JSON' })
              return
            }
          } else {
            send(res, 502, { ok: false, error: '视觉接口返回 ' + response.status + '：' + text.slice(0, 160) })
            return
          }
        }

        if (rows.length === 0) {
          send(res, 200, {
            ok: false,
            error: ocrError
              ? '截图识别失败：' + ocrError
              : (harnessError
                ? (String(harnessError).includes('读不了图')
                  ? '当前 Harness 模型不支持读图，所以截图识别用不了。请换一个支持图片的模型，或在「备用接口」里配置视觉接口；也可以先用 Excel/CSV 导入。'
                  : '识别失败：' + harnessError)
                : '没有识别出成交记录，换一张更清晰的截图试试'),
            raw: harnessText.slice(0, 400),
            debug: { ocrLines: ocrLines.length, ocrError: ocrError.slice(0, 160), ocrText: ocrTextOut.slice(0, 200), paths: ocrDebugPaths.slice(-2) }
          })
          return
        }
        send(res, 200, { ok: true, source, rows: rows.slice(0, 200) })
        return
      }

      if (req.method === 'POST' && suffix === '/map-columns') {
        const body = await readJson(req)
        if (state.vision?.enabled !== true) {
          send(res, 400, { ok: false, error: '需要先打开「联网识别」开关' })
          return
        }
        const header = Array.isArray(body?.header) ? body.header.slice(0, 30).map((x) => String(x)) : []
        const sample = Array.isArray(body?.sample) ? body.sample.slice(0, 3).map((r) => (Array.isArray(r) ? r.slice(0, 30).map((x) => String(x)) : [])) : []
        if (!header.length) { send(res, 400, { ok: false, error: '缺少表头' }); return }
        const prompt = [
          '你在帮用户把成交表格的列对应到固定字段。',
          '字段有：date(日期)、time(成交时间)、side(买入/卖出/分红)、price(成交价)、qty(成交数量)、fee(费用)、name(股票名称)。',
          '只输出一个 JSON 对象，键是字段名，值是该字段所在的列序号（从 0 开始），没有的字段输出 null。不要解释。',
          '表头：' + JSON.stringify(header),
          '样例行：' + JSON.stringify(sample)
        ].join('\n')
        try {
          const result = await askHarnessText(ctx, prompt)
          if (!result.ok) { send(res, 200, { ok: false, error: result.error || '模型不可用' }); return }
          const match = String(result.text || '').match(/\{[\s\S]*\}/)
          if (!match) { send(res, 200, { ok: false, error: '模型没有返回可用的列映射' }); return }
          let mapping = {}
          try { mapping = JSON.parse(match[0]) } catch { mapping = {} }
          const clean = {}
          for (const key of ['date', 'time', 'side', 'price', 'qty', 'fee', 'name']) {
            const value = mapping[key]
            if (Number.isInteger(value) && value >= 0 && value < header.length) clean[key] = value
          }
          send(res, 200, { ok: true, mapping: clean })
        } catch (error) {
          send(res, 200, { ok: false, error: error?.message || String(error) })
        }
        return
      }

      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const type = str(body?.type)
        const action = actions[type]
        if (!action) {
          send(res, 400, { ok: false, error: '未知操作：' + type })
          return
        }
        state = action(state, isObject(body.payload) ? body.payload : {})
        persist(state)
        send(res, 200, { ok: true, state })
        return
      }

      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      if (status >= 500) ctx.logger?.warn?.('positions: ' + (error?.message ?? String(error)))
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  const theoryFile = join(dataDir, 'theory.json')
  function loadTheory() {
    try {
      return normalizeTheoryStore(JSON.parse(readFileSync(theoryFile, 'utf8')))
    } catch {
      return normalizeTheoryStore({})
    }
  }
  function persistTheory(data) {
    const tmp = theoryFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, theoryFile)
  }
  let theory = loadTheory()

  /* ---------------------------------------------------- 数据库（SQLite 真库） */
  const dbFile = join(dataDir, 'positions.sqlite')
  const db = new DatabaseSync(dbFile)
  const dbRead = new DatabaseSync(dbFile, { readOnly: true })
  db.exec(`
    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY, kind TEXT, standard_id TEXT, name TEXT, note TEXT,
      fields TEXT, derived TEXT, file_source TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS dataset_rows (
      id TEXT PRIMARY KEY, dataset_id TEXT, date TEXT, values_json TEXT, tags TEXT, updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dataset_rows ON dataset_rows(dataset_id);
  `)
  const datasetCols = db.prepare('PRAGMA table_info(datasets)').all().map((c) => c.name)
  if (!datasetCols.includes('input_map')) db.exec('ALTER TABLE datasets ADD COLUMN input_map TEXT')
  if (!datasetCols.includes('rules')) db.exec('ALTER TABLE datasets ADD COLUMN rules TEXT')
  const safeJson = (text, fallback) => {
    try { return JSON.parse(text) } catch { return fallback }
  }
  const dbUpsertDataset = db.prepare(`
    INSERT INTO datasets (id, kind, standard_id, name, note, fields, derived, file_source, input_map, rules, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind, standard_id = excluded.standard_id, name = excluded.name, note = excluded.note,
      fields = excluded.fields, derived = excluded.derived, file_source = excluded.file_source,
      input_map = excluded.input_map, rules = excluded.rules, updated_at = excluded.updated_at
  `)
  const dbDeleteRows = db.prepare('DELETE FROM dataset_rows WHERE dataset_id = ?')
  const dbInsertRow = db.prepare('INSERT INTO dataset_rows (id, dataset_id, date, values_json, tags, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
  const dbRowsOf = db.prepare('SELECT * FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid')
  const dbDatasets = db.prepare('SELECT * FROM datasets ORDER BY created_at')
  const dbCount = db.prepare('SELECT COUNT(*) AS n FROM datasets')

  function dbSaveDataset(dataset) {
    const now = new Date().toISOString()
    dbUpsertDataset.run(
      dataset.id, dataset.kind || 'table', dataset.standardId || '', dataset.name, dataset.note || '',
      JSON.stringify(dataset.fields || []), JSON.stringify(dataset.derived || []),
      dataset.fileSource ? JSON.stringify(dataset.fileSource) : '',
      JSON.stringify(dataset.inputMap || {}),
      JSON.stringify(dataset.rules || []),
      dataset.createdAt || now, now
    )
    dbDeleteRows.run(dataset.id)
    for (const row of dataset.rows || []) {
      try {
        dbInsertRow.run(row.id, dataset.id, row.date || '', JSON.stringify(row.values || {}), JSON.stringify(row.tags || []), now)
      } catch (error) {
        const message = String(error && error.message ? error.message : error)
        if (!message.includes('UNIQUE')) throw error
        row.id = newRowId()
        dbInsertRow.run(row.id, dataset.id, row.date || '', JSON.stringify(row.values || {}), JSON.stringify(row.tags || []), now)
      }
    }
    return dataset
  }

  function dbDeleteDataset(id) {
    dbDeleteRows.run(id)
    db.prepare('DELETE FROM datasets WHERE id = ?').run(id)
  }

  function dbLoadDatasets(options = {}) {
    const withRows = options.withRows !== false
    const dbRowCount = dbRead.prepare('SELECT COUNT(*) AS n FROM dataset_rows WHERE dataset_id = ?')
    const list = dbDatasets.all().map((d) => {
      const rows = withRows
        ? dbRowsOf.all(d.id).map((r) => ({
            id: r.id,
            date: r.date,
            values: safeJson(r.values_json, {}),
            tags: safeJson(r.tags, []),
            updatedAt: r.updated_at
          }))
        : []
      const dataset = normalizeDataset({
        id: d.id,
        kind: d.kind,
        standardId: d.standard_id,
        name: d.name,
        note: d.note,
        fields: safeJson(d.fields, []),
        derived: safeJson(d.derived, []),
        fileSource: d.file_source ? safeJson(d.file_source, null) : null,
        inputMap: d.input_map ? safeJson(d.input_map, {}) : {},
        rules: d.rules ? safeJson(d.rules, []) : {},
        createdAt: d.created_at,
        updatedAt: d.updated_at,
        rowCount: withRows ? rows.length : dbRowCount.get(d.id).n,
        rows
      })
      return dataset
    }).filter(Boolean)

    // 同一个文件被反复点成多张表：只保留行数最多的一张（其余是缓存，删掉不丢文件）
    const byPath = new Map()
    for (const ds of list) {
      const path = ds.fileSource && ds.fileSource.path
      if (!path) continue
      const prev = byPath.get(path)
      if (!prev || (ds.rowCount || 0) > (prev.rowCount || 0)) byPath.set(path, ds)
    }
    if (byPath.size) {
      const keep = new Set(Array.from(byPath.values()).map((d) => d.id))
      for (const ds of list) {
        const path = ds.fileSource && ds.fileSource.path
        if (path && !keep.has(ds.id)) dbDeleteDataset(ds.id)
      }
      return list.filter((ds) => !(ds.fileSource && ds.fileSource.path && !keep.has(ds.id)))
    }
    return list
  }

  // 首次把 theory.json 里的数据集搬进 SQLite（搬完就从 JSON 里删掉，避免两份）
  if (dbCount.get().n === 0 && theory.datasets.length) {
    for (const ds of theory.datasets) dbSaveDataset(ds)
    theory.datasets = []
    persistTheory(theory)
  }
  // 数据集行不再随列表加载，GET 时只给 rowCount；点开某张表再单独取
  theory.datasets = dbLoadDatasets({ withRows: false })
  ctx.effect(() => () => {
    try { db.close() } catch { /* ignore */ }
    try { dbRead.close() } catch { /* ignore */ }
  })

  const RULE_OPS = ['vwap', 'rsi', 'lowest', 'volratio']

  function findFieldByLabel(dataset, label) {
    const key = str(label).trim()
    if (!key) return null
    return (dataset.fields || []).find((f) => f.label === key || f.key === key) || null
  }

  function ensureCalcField(dataset, label, unit) {
    const existing = findFieldByLabel(dataset, label)
    if (existing) {
      existing.type = existing.type === 'text' ? 'number' : existing.type
      if (unit && !existing.unit) existing.unit = unit
      return existing.key
    }
    const key = 'calc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5)
    dataset.fields = (dataset.fields || []).concat([{ key, label: str(label).slice(0, 30), type: 'number', unit: str(unit).slice(0, 10), options: [] }])
    return key
  }

  function applyRuleToDataset(dataset, rule) {
    let logic
    try { logic = JSON.parse(rule.logic) } catch { throw bad('规则逻辑不是合法 JSON') }
    const steps = Array.isArray(logic) ? logic : (Array.isArray(logic?.steps) ? logic.steps : null)
    if (!steps || !steps.length) throw bad('规则里没有 steps')
    const rows = dataset.rows || []
    if (!rows.length) throw bad('这张表还没有行')
    const timeField = findFieldByLabel(dataset, '时间') || findFieldByLabel(dataset, '日期') || findFieldByLabel(dataset, 'date')
    const dateOf = (row) => {
      const raw = timeField ? String(row.values[timeField.key] || '') : String(row.date || '')
      return raw.slice(0, 10)
    }
    const numOf = (row, label) => {
      const field = findFieldByLabel(dataset, label)
      if (!field) throw bad('找不到列：' + label)
      const n = Number(row.values[field.key])
      return Number.isFinite(n) ? n : null
    }
    const added = []
    for (const step of steps) {
      const op = str(step?.op).trim()
      if (!RULE_OPS.includes(op)) throw bad('不支持的加工：' + op)
      if (op === 'vwap') {
        const outField = ensureCalcField(dataset, str(step.out) || '均价线', '')
        const unit = str(step.unit) === '股' ? 1 : 100
        let sumAmount = 0
        let sumVolume = 0
        let currentDay = null
        for (const row of rows) {
          const day = dateOf(row)
          if (day !== currentDay) { currentDay = day; sumAmount = 0; sumVolume = 0 }
          const amount = numOf(row, step.amount)
          const volume = numOf(row, step.volume)
          if (amount !== null) sumAmount += amount
          if (volume !== null) sumVolume += volume * unit
          row.values[outField] = sumVolume > 0 ? Math.round((sumAmount / sumVolume) * 1000) / 1000 : undefined
        }
        added.push(str(step.out) || '均价线')
      } else if (op === 'rsi') {
        const outField = ensureCalcField(dataset, str(step.out) || 'RSI', '')
        const period = Math.max(2, Math.min(100, Math.round(num(step.period, 14))))
        const closes = rows.map((row) => numOf(row, step.source))
        let avgGain = 0
        let avgLoss = 0
        for (let i = 1; i < closes.length; i++) {
          const prev = closes[i - 1]
          const cur = closes[i]
          let rsi = undefined
          if (prev !== null && cur !== null) {
            const diff = cur - prev
            const gain = diff > 0 ? diff : 0
            const loss = diff < 0 ? -diff : 0
            if (i <= period) {
              avgGain += gain / period
              avgLoss += loss / period
              if (i < period) rsi = undefined
              else rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
            } else {
              avgGain = (avgGain * (period - 1) + gain) / period
              avgLoss = (avgLoss * (period - 1) + loss) / period
              rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
            }
          }
          rows[i].values[outField] = rsi === undefined ? undefined : Math.round(rsi * 100) / 100
        }
        added.push(str(step.out) || 'RSI')
      } else if (op === 'lowest') {
        const outField = ensureCalcField(dataset, str(step.out) || '前低', '')
        const sourceKey = findFieldByLabel(dataset, step.source)
        if (!sourceKey) throw bad('找不到列：' + step.source)
        const mode = str(step.mode) === 'prevDay' ? 'prevDay' : 'today'
        let currentDay = null
        let running = null
        let prevDayMin = null
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          const day = dateOf(row)
          if (day !== currentDay) {
            if (running !== null) prevDayMin = running
            currentDay = day
            running = null
          }
          const value = numOf(row, step.source)
          let out
          if (mode === 'today') out = running === null ? prevDayMin : running
          else out = prevDayMin
          row.values[outField] = out === null || out === undefined ? undefined : Math.round(out * 1000) / 1000
          if (value !== null) running = running === null ? value : Math.min(running, value)
        }
        added.push(str(step.out) || '前低')
      } else if (op === 'volratio') {
        const outField = ensureCalcField(dataset, str(step.out) || '量比', '')
        const sourceKey = findFieldByLabel(dataset, step.source)
        if (!sourceKey) throw bad('找不到列：' + step.source)
        const mode = str(step.mode) === 'sameMinute' ? 'sameMinute' : 'bar'
        const period = Math.max(2, Math.min(240, Math.round(num(step.period, 20))))
        const vols = rows.map((row) => numOf(row, step.source))
        if (mode === 'sameMinute') {
          const days = Math.max(1, Math.min(30, Math.round(num(step.days, 5))))
          const minuteOf = (row) => {
            const raw = timeField ? String(row.values[timeField.key] || '') : ''
            const hit = raw.match(/(\d{1,2}:\d{2})/)
            return hit ? hit[1].padStart(5, '0') : ''
          }
          const byMinute = new Map()
          for (let i = 0; i < rows.length; i++) {
            if (vols[i] === null) continue
            const key = minuteOf(rows[i])
            if (!key) continue
            if (!byMinute.has(key)) byMinute.set(key, [])
            byMinute.get(key).push({ day: dateOf(rows[i]), vol: vols[i], index: i })
          }
          for (let i = 0; i < rows.length; i++) {
            const key = minuteOf(rows[i])
            const list = byMinute.get(key) || []
            const day = dateOf(rows[i])
            const prev = list.filter((x) => x.day < day).slice(-days)
            let out
            if (prev.length && vols[i] !== null) {
              const avg = prev.reduce((a, b) => a + b.vol, 0) / prev.length
              if (avg > 0) out = Math.round((vols[i] / avg) * 100) / 100
            }
            rows[i].values[outField] = out
          }
        } else {
          for (let i = 0; i < rows.length; i++) {
            let out
            if (i >= period) {
              const prev = vols.slice(i - period, i).filter((v) => v !== null)
              if (prev.length) {
                const avg = prev.reduce((a, b) => a + b, 0) / prev.length
                if (avg > 0 && vols[i] !== null) out = Math.round((vols[i] / avg) * 100) / 100
              }
            }
            rows[i].values[outField] = out
          }
        }
        added.push(str(step.out) || '量比')
      }
    }
    return added
  }

  function runCardBacktest(state, payload) {
    const datasetId = str(payload?.datasetId).trim()
    const cardId = str(payload?.cardId).trim()
    const card = (state.cards || []).find((c) => c.id === cardId)
    if (!card) throw bad('找不到策略卡')
    const ds = dbLoadDatasets({ withRows: false }).find((d) => d.id === datasetId)
    if (!ds) throw bad('找不到数据集')
    const priceField = str(payload?.priceField).trim()
    const fieldKeys = new Set((ds.fields || []).map((f) => f.key))
    if (!fieldKeys.has(priceField)) throw bad('价格列不存在')
    const conditions = Array.isArray(payload?.conditions) ? payload.conditions.filter(isObject) : []
    if (!conditions.length) throw bad('至少加一个条件')
    for (const c of conditions) {
      if (!fieldKeys.has(str(c.field))) throw bad('条件列不存在：' + c.field)
      if (!['>', '<', '>=', '<=', '==', '!='].includes(str(c.op))) throw bad('不支持的运算符：' + c.op)
      if (c.value === undefined || c.value === null || String(c.value).trim() === '') throw bad('条件缺比较值')
    }
    const holdDays = Math.max(1, Math.min(250, Math.round(num(payload?.holdDays, 5))))
    const direction = str(payload?.direction) === 'sell' ? 'sell' : 'buy'

    const rows = []
    for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(datasetId)) {
      let values
      try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
      rows.push({ date: row.date || '', values })
    }
    if (!rows.length) throw bad('数据集没有行')
    const priceOf = (r) => Number(r.values[priceField])
    const hits = []
    let signals = 0
    let wins = 0
    const returns = []
    let best = null
    let worst = null
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      let ok = true
      for (const c of conditions) {
        const raw = r.values[str(c.field)]
        const n = Number(raw)
        const cmp = Number(c.value)
        const useNum = Number.isFinite(n) && Number.isFinite(cmp)
        let res
        if (useNum) {
          if (c.op === '>') res = n > cmp
          else if (c.op === '<') res = n < cmp
          else if (c.op === '>=') res = n >= cmp
          else if (c.op === '<=') res = n <= cmp
          else if (c.op === '==') res = n === cmp
          else res = n !== cmp
        } else {
          const a = String(raw === undefined ? '' : raw)
          const b = String(c.value)
          if (c.op === '==') res = a === b
          else if (c.op === '!=') res = a !== b
          else res = false
        }
        if (!res) { ok = false; break }
      }
      if (!ok) continue
      const j = i + holdDays
      if (j >= rows.length) continue
      const p0 = priceOf(r)
      const p1 = priceOf(rows[j])
      if (!Number.isFinite(p0) || !Number.isFinite(p1) || p0 <= 0) continue
      let ret = p1 / p0 - 1
      if (direction === 'sell') ret = -ret
      signals++
      returns.push(ret)
      if (ret > 0) wins++
      if (best === null || ret > best) best = ret
      if (worst === null || ret < worst) worst = ret
      if (hits.length < 50) hits.push({ date: r.date, price: p0, next: p1, ret })
    }
    const summary = {
      mode: 'card',
      rows: rows.length,
      signals,
      wins,
      winRate: signals ? wins / signals : 0,
      avgReturn: returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0,
      best: best === null ? 0 : best,
      worst: worst === null ? 0 : worst
    }
    const run = {
      id: 'bt-' + Date.now(),
      at: new Date().toISOString(),
      mode: 'card',
      cardId: card.id,
      cardName: card.name,
      datasetId: ds.id,
      datasetName: ds.name,
      rows: rows.length,
      holdDays,
      direction,
      priceField,
      conditions: conditions.map((c) => ({ field: str(c.field), op: str(c.op), value: c.value })),
      summary,
      sample: hits
    }
    state.backtests = [run].concat(state.backtests || []).slice(0, 20)
    state.lastBacktest = run.id
    return state
  }

  const theoryActions = {
    saveTheory(state, payload) {
      const item = normalizeTheoryItem(payload?.item)
      if (!item) throw bad('标题不能为空')
      const index = state.items.findIndex((t) => t.id === item.id)
      if (index >= 0) state.items[index] = item
      else state.items.push(item)
      return state
    },
    deleteTheory(state, payload) {
      const id = str(payload?.id).trim()
      state.items = state.items.filter((t) => t.id !== id)
      delete state.values[id]
      return state
    },
    addInbox(state, payload) {
      const item = normalizeInbox(payload)
      if (!item) throw bad('内容不能为空')
      state.inbox.push(item)
      return state
    },
    updateInbox(state, payload) {
      const id = str(payload?.id).trim()
      const item = state.inbox.find((i) => i.id === id)
      if (!item) throw bad('找不到这条速记')
      const text = str(payload?.text).trim()
      if (!text) throw bad('内容不能为空')
      item.text = text.slice(0, 2000)
      if (INBOX_TAGS.includes(payload?.tag)) item.tag = payload.tag
      return state
    },
    deleteInbox(state, payload) {
      const id = str(payload?.id).trim()
      state.inbox = state.inbox.filter((i) => i.id !== id)
      return state
    },
    convertInbox(state, payload) {
      const id = str(payload?.id).trim()
      const to = payload?.to === 'standard' ? 'standard' : 'card'
      const item = state.inbox.find((i) => i.id === id)
      if (!item) throw bad('找不到这条速记')
      if (to === 'card') {
        state.cards.push(normalizeCard({ name: item.text.slice(0, 40), tag: '', ifText: '', thenText: '', elseText: '' }))
      } else {
        state.standards.push(normalizeStandard({ name: item.text.slice(0, 40), tag: '', logic: '', note: item.text }))
      }
      item.convertedTo = to
      return state
    },
    saveStandard(state, payload) {
      const std = normalizeStandard(payload?.standard)
      if (!std) throw bad('标准名称不能为空')
      upsertStandard(state, std)
      state.eval27 = eval27FromStandards(state.standards)
      return state
    },
    deleteStandard(state, payload) {
      const id = str(payload?.id).trim()
      state.standards = state.standards.filter((x) => x.id !== id)
      return state
    },

    saveCard(state, payload) {
      const card = normalizeCard(payload?.card)
      if (!card) throw bad('策略卡名称不能为空')
      const index = state.cards.findIndex((c) => c.id === card.id)
      if (index >= 0) state.cards[index] = Object.assign({}, state.cards[index], card)
      else state.cards.push(card)
      return state
    },
    deleteCard(state, payload) {
      const id = str(payload?.id).trim()
      state.cards = state.cards.filter((c) => c.id !== id)
      if (payload?.keepLogs !== true) state.logs = state.logs.filter((l) => l.cardId !== id)
      return state
    },
    saveLog(state, payload) {
      const log = normalizeLog(payload?.log)
      if (!log) throw bad('交易日志缺少必填项（日期范围 / 标的 / 策略卡）')
      if (!state.cards.some((c) => c.id === log.cardId)) {
        const existing = state.logs.find((l) => l.id === log.id)
        if (!existing || existing.cardId !== log.cardId) throw bad('关联的策略卡不存在')
      }
      const index = state.logs.findIndex((l) => l.id === log.id)
      if (index >= 0) state.logs[index] = Object.assign({}, state.logs[index], log)
      else state.logs.push(log)
      return state
    },
    deleteLog(state, payload) {
      const id = str(payload?.id).trim()
      state.logs = state.logs.filter((l) => l.id !== id)
      return state
    },

    saveDataset(state, payload) {
      const dataset = normalizeDataset(payload?.dataset)
      if (!dataset) throw bad('数据集名称不能为空')
      dbSaveDataset(dataset)
      state.datasets = dbLoadDatasets()
      return state
    },
    deleteDataset(state, payload) {
      const id = str(payload?.id).trim()
      dbDeleteDataset(id)
      state.datasets = dbLoadDatasets()
      return state
    },
    openFolder(state, payload) {
      const dir = str(payload?.dir).trim() || dataFolder
      if (!existsSync(dir)) throw bad('目录不存在：' + dir)
      if (process.platform === 'win32') {
        const child = spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' })
        child.unref()
      }
      return state
    },
    inspectDb(state) {      const names = dbRead.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
      state.dbInfo = {
        path: dbFile,
        tables: names.map((t) => ({
          name: t.name,
          rows: dbRead.prepare('SELECT COUNT(*) AS n FROM "' + t.name.replace(/"/g, '""') + '"').get().n,
          columns: dbRead.prepare('PRAGMA table_info("' + t.name.replace(/"/g, '""') + '")').all().map((c) => ({ name: c.name, type: c.type }))
        })),
        at: new Date().toISOString()
      }
      return state
    },
    queryDb(state, payload) {
      const sql = str(payload?.sql).trim()
      if (!/^select\s/i.test(sql)) throw bad('只支持 SELECT 查询')
      if (/;\s*\S/.test(sql)) throw bad('一次只能跑一条 SELECT')
      let rows
      try {
        rows = dbRead.prepare(sql).all()
      } catch (error) {
        throw bad('SQL 执行失败：' + (error?.message || error))
      }
      state.lastQuery = {
        sql,
        columns: rows.length ? Object.keys(rows[0]) : [],
        rows: rows.slice(0, 500),
        at: new Date().toISOString()
      }
      return state
    },
    async aiRules(state, payload) {
      const id = str(payload?.id).trim()
      const standard = state.standards.find((s) => s.id === id)
      if (!standard) throw bad('找不到字段')
      if (standard.kind !== 'band') throw bad('AI 生成目前只支持分档标准（量比档 / 换手档 / 振幅档）')
      const engine = standard.engine || {}
      const names = (engine.industries || []).map((i) => i.name).filter((n) => n && n !== '默认')
      if (!names.length) throw bad('这个字段还没有行业列表')

      // 可选的联网取数：东方财富行业板块实时换手率/振幅
      const webLines = []
      if (payload?.useWeb === true) {
        let boards
        try {
          boards = await fetchEastmoneyIndustries()
        } catch (error) {
          throw bad('联网失败（' + String(error?.message || error) + '）：插件进程访问不了东方财富，检查宿主网络/代理')
        }
        for (const name of names) {
          const hits = matchIndustryBoards(name, boards)
          if (!hits.length) { webLines.push(name + '：未匹配到板块'); continue }
          const turnover = hits.reduce((sum, b) => sum + (Number.isFinite(b.turnover) ? b.turnover : 0), 0) / hits.length
          const amplitude = hits.reduce((sum, b) => sum + (Number.isFinite(b.amplitude) ? b.amplitude : 0), 0) / hits.length
          webLines.push(name + '：换手率 ' + turnover.toFixed(2) + '%，振幅 ' + amplitude.toFixed(2) + '%（板块 ' + hits.map((b) => b.name).join('/') + '）')
        }
      }

      const prompt = [
        '你是 A 股行业量化阈值助手。给出 A 股【全部一级行业】的分档阈值（单位 %，数字，保留 1 位小数）。',
        '规则：低 = 不超过 low；中 = 大于 low 且不超过 mid；高 = 大于 mid；必须 low < mid。',
        '覆盖全部行业（东方财富/申万一级分类，约 30 个），不要漏；下列已有行业必须包含：' + JSON.stringify(names),
        webLines.length
          ? '以下是东方财富行业板块的实时数据，作为参考（不是历史分布，只能当锚）：\n' + webLines.join('\n')
          : '',
        '只输出 JSON：{"industries":[{"name":"行业名","low":数字,"mid":数字}]}，不要解释、不要 Markdown。',
        '字段：' + standard.name
      ].filter(Boolean).join('\n')
      const result = await askHarnessText(ctx, prompt)
      if (!result.ok) throw bad(result.error || '模型不可用')
      const match = String(result.text || '').match(/\{[\s\S]*\}/)
      if (!match) throw bad('模型没有返回可用的 JSON')
      let parsed
      try { parsed = JSON.parse(match[0]) } catch { throw bad('模型返回的不是合法 JSON') }
      const list = Array.isArray(parsed?.industries) ? parsed.industries : []
      const nextIndustries = (engine.industries || []).map((i) => Object.assign({}, i))
      const byName = new Map(nextIndustries.map((i) => [i.name, i]))
      let updated = 0
      let added = 0
      for (const item of list) {
        const name = str(item?.name).trim()
        if (!name) continue
        const low = Number(item.low)
        const mid = Number(item.mid)
        if (!Number.isFinite(low) || !Number.isFinite(mid) || low < 0 || !(low <= mid)) continue
        const hit = byName.get(name)
        if (hit) {
          hit.low = low
          hit.mid = mid
          updated++
          continue
        }
        if (name === '默认' || nextIndustries.length >= 80) continue
        const created = { name, aliases: [], low, mid }
        nextIndustries.push(created)
        byName.set(name, created)
        added++
      }
      if (!updated && !added) throw bad('模型返回的行业名一个都没对上')
      state.aiDraft = {
        id,
        updated,
        added,
        at: new Date().toISOString(),
        webUsed: webLines.length > 0,
        webLines,
        standard: Object.assign({}, standard, {
          engine: Object.assign({}, engine, { mode: 'industry', industries: nextIndustries }),
          source: Object.assign({}, standard.source, {
            mode: 'web',
            note: (webLines.length ? '东方财富板块数据 + AI 生成于 ' : 'AI 生成于 ') + new Date().toISOString().slice(0, 10),
            updatedAt: new Date().toISOString()
          })
        })
      }
      return state
    },
    async testNet(state) {
      const started = Date.now()
      try {
        const boards = await fetchEastmoneyIndustries()
        state.netProbe = {
          ok: true,
          ms: Date.now() - started,
          count: boards.length,
          sample: boards.slice(0, 3),
          at: new Date().toISOString()
        }
      } catch (error) {
        state.netProbe = {
          ok: false,
          ms: Date.now() - started,
          error: String(error?.message || error),
          at: new Date().toISOString()
        }
      }
      return state
    },
    async aiChat(state, payload) {
      const text = str(payload?.text).trim()
      if (!text) throw bad('先说一句你想要什么数据')
      state.chat = (state.chat || []).concat([{ role: 'user', text: text.slice(0, 2000), at: new Date().toISOString() }]).slice(-100)
      const transcript = state.chat.map((m) => (m.role === 'user' ? '用户：' : '助手：') + m.text).join('\n')
      const prompt = [
        '你是「持仓成本台」的数据顾问，帮用户为数据库准备数据。',
        '要求：1) 先弄清用途、更新频率、需要哪些字段、股票范围；2) 给出可落地的获取方案（东方财富下载、同花顺/通达信导出、CSV/Excel、本地已有文件、聚宽导出），说明字段与格式；3) 告诉用户怎么导入插件（CSV/TSV 表头写字段名，放进数据文件夹用「文件源」建表）；4) 不要编造不存在的接口或数据；回答简短、分点。',
        '历史对话：',
        transcript,
        '请回复最新一条用户消息。'
      ].join('\n')
      const result = await askHarnessText(ctx, prompt)
      if (!result.ok) throw bad(result.error || '模型不可用')
      state.chat = state.chat.concat([{ role: 'assistant', text: String(result.text || '').slice(0, 4000), at: new Date().toISOString() }]).slice(-100)
      return state
    },
    clearChat(state) {
      state.chat = []
      return state
    },
    runBacktest(state, payload) {
      if (str(payload?.cardId).trim()) return runCardBacktest(state, payload)
      const standardId = str(payload?.standardId).trim()
      const datasetId = str(payload?.datasetId).trim()
      const std = (state.standards || []).find((s) => s.id === standardId)
      if (!std) throw bad('找不到字段标准')
      const ds = dbLoadDatasets({ withRows: false }).find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const mapping = isObject(payload?.mapping) && Object.keys(payload.mapping).length
        ? payload.mapping
        : (ds.inputMap || {})
      const inputs = (std.inputs || []).filter((i) => i.type !== 'standard')
      for (const input of inputs) {
        if (!str(mapping[input.key]).trim()) throw bad('还没有把「' + input.label + '」映射到表里的列')
      }
      const fieldKeys = new Set((ds.fields || []).map((f) => f.key))
      for (const input of inputs) {
        if (!fieldKeys.has(str(mapping[input.key]).trim())) throw bad('映射的列不存在：' + mapping[input.key])
      }

      const summary = {
        rows: 0,
        computed: 0,
        skipped: 0,
        band: { low: 0, mid: 0, high: 0, empty: 0 },
        combos: {},
        combosHit: 0
      }
      const sample = []
      let rows
      try {
        rows = dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(datasetId)
      } catch (error) {
        throw bad('读取数据行失败：' + (error?.message || error))
      }
      const fieldList = ds.fields || []
      for (const row of rows) {
        summary.rows++
        let values
        try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
        const inputValues = {}
        for (const input of inputs) inputValues[input.key] = values[mapping[input.key]]
        const result = computeStandardValue(state.standards, std.id, inputValues)
        const hasOutput = Object.keys(result || {}).some((k) => result[k] !== undefined && result[k] !== '')
        if (!hasOutput) { summary.skipped++; continue }
        summary.computed++
        if (std.kind === 'band') {
          const band = result.band
          if (band === '低') summary.band.low++
          else if (band === '中') summary.band.mid++
          else if (band === '高') summary.band.high++
          else summary.band.empty++
        } else if (std.kind === 'combo') {
          const id = String(result.id || '')
          if (id) {
            summary.combos[id] = (summary.combos[id] || 0) + 1
            summary.combosHit++
          }
        }
        if (sample.length < 50) {
          const shown = {}
          for (const input of inputs) shown[input.label] = values[mapping[input.key]]
          sample.push({ date: row.date || '', inputs: shown, output: result })
        }
      }
      const run = {
        id: 'bt-' + Date.now(),
        at: new Date().toISOString(),
        standardId: std.id,
        standardName: std.name,
        standardVersion: std.version || 1,
        datasetId: ds.id,
        datasetName: ds.name,
        rows: summary.rows,
        mapping,
        summary,
        sample
      }
      state.backtests = [run].concat(state.backtests || []).slice(0, 20)
      state.lastBacktest = run.id
      return state
    },
    deleteBacktest(state, payload) {
      const id = str(payload?.id).trim()
      state.backtests = (state.backtests || []).filter((r) => r.id !== id)
      return state
    },
    scanDir(state, payload) {
      const dir = str(payload?.dir).trim() || dataFolder
      if (!existsSync(dir)) {
        try { mkdirSync(dir, { recursive: true }) } catch { throw bad('目录创建失败：' + dir) }
      }
      const files = readdirSync(dir)
        .filter((name) => /\.(csv|tsv|txt|xlsx)$/i.test(name))
        .map((name) => {
          const full = join(dir, name)
          const info = statSync(full)
          return { name, size: info.size, mtime: info.mtime.toISOString() }
        })
        .slice(0, 300)
      state.lastScan = { dir, files, at: new Date().toISOString() }
      return state
    },
    createFileDataset(state, payload) {
      const filePath = str(payload?.path).trim()
      if (!filePath) throw bad('缺少文件路径')
      if (!existsSync(filePath)) throw bad('文件不存在：' + filePath)
      const existing = dbLoadDatasets().find((d) => d.fileSource && d.fileSource.path === filePath)
      if (existing) {
        // 同一个文件反复点：复用已有表，按最新文件内容覆盖行
        const table = readTableFile(filePath)
        if (table.header.length === existing.fields.length) {
          existing.rows = table.rows.map((cells) => {
            const values = {}
            existing.fields.forEach((f, i) => {
              const v = cells[i]
              if (v === undefined || v === '') return
              values[f.key] = f.type === 'number' ? Number(v) : v
            })
            return { id: newRowId(), date: '', values, tags: [] }
          })
          existing.fileSource.syncedAt = new Date().toISOString()
          dbSaveDataset(existing)
          state.datasets = dbLoadDatasets()
          state.lastScan = null
          return state
        }
      }
      const table = readTableFile(filePath)
      const dataset = datasetFromTable(filePath, str(payload?.name).trim() || basename(filePath), table)
      if (!dataset) throw bad('文件里没有可用数据')
      dbSaveDataset(dataset)
      state.datasets = dbLoadDatasets()
      state.lastScan = null
      return state
    },
    refreshDatasets(state) {
      state.datasets = dbLoadDatasets({ withRows: false })
      return state
    },
    saveRule(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const raw = isObject(payload?.rule) ? payload.rule : {}
      const rule = {
        id: str(raw.id).trim().slice(0, 40) || 'rule-' + Date.now(),
        name: str(raw.name).trim().slice(0, 40),
        description: str(raw.description).slice(0, 800),
        logic: str(raw.logic).slice(0, 4000),
        createdAt: str(raw.createdAt) || new Date().toISOString()
      }
      if (!rule.name) throw bad('规则名称不能为空')
      if (!str(raw.id).trim()) {
        const same = (ds.rules || []).find((r) => r.name === rule.name && r.logic === rule.logic)
        if (same) rule.id = same.id
      }
      ds.rules = (ds.rules || []).filter((r) => r.id !== rule.id).concat([rule]).slice(0, 20)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      return state
    },
    deleteRule(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      ds.rules = (ds.rules || []).filter((r) => r.id !== str(payload?.id))
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      return state
    },
    applyRule(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const rule = (ds.rules || []).find((r) => r.id === str(payload?.id))
      if (!rule) throw bad('找不到规则')
      if (!rule.logic.trim()) throw bad('这条规则还没有可执行逻辑')
      const added = applyRuleToDataset(ds, rule)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastRule = { datasetId: ds.id, ruleId: rule.id, added, at: new Date().toISOString() }
      return state
    },
    getDataset(state, payload) {
      const id = str(payload?.id).trim()
      const dataset = dbLoadDatasets().find((d) => d.id === id)
      if (!dataset) throw bad('找不到数据集')
      state.dataset = dataset
      return state
    },
    syncFileDataset(state, payload) {
      const id = str(payload?.id).trim()
      const current = dbLoadDatasets().find((d) => d.id === id)
      if (!current || !current.fileSource) throw bad('这不是文件源数据集')
      if (!existsSync(current.fileSource.path)) throw bad('文件不见了：' + current.fileSource.path)
      const table = readTableFile(current.fileSource.path)
      if (table.header.length !== current.fields.length) {
        throw bad('文件列数变了（原来 ' + current.fields.length + ' 列，现在 ' + table.header.length + ' 列），先别同步，核对一下表头')
      }
      const timeIndex = current.fields.findIndex((f) => /时间|日期/.test(f.label))
      const dateOfCells = (cells) => {
        const raw = timeIndex >= 0 ? String(cells[timeIndex] || '') : ''
        const hit = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
        return hit ? hit[1] + '-' + String(hit[2]).padStart(2, '0') + '-' + String(hit[3]).padStart(2, '0') : ''
      }
      const rows = table.rows.map((cells) => {
        const values = {}
        current.fields.forEach((f, i) => {
          const v = cells[i]
          if (v === undefined || v === '') return
          values[f.key] = f.type === 'number' ? (numericCell(v) === null ? v : numericCell(v)) : v
        })
        return { id: newRowId(), date: dateOfCells(cells), values, tags: [] }
      })
      // 表头也按最新文件更新（修早先编码错误导入的乱码列名）
      current.fields = current.fields.map((f, i) => Object.assign({}, f, { label: table.header[i] || f.label }))
      if (current.fileSource) current.fileSource.header = table.header
      const next = Object.assign({}, current, {
        rows,
        fileSource: Object.assign({}, current.fileSource, { header: table.header, syncedAt: new Date().toISOString() })
      })
      dbSaveDataset(next)
      state.datasets = dbLoadDatasets()
      return state
    },

    saveEval27(state, payload) {
      state.standards = applyEval27ToStandards(state.standards, normalizeEval27(payload?.rules))
      state.eval27 = eval27FromStandards(state.standards)
      return state
    },
    saveStandards(state, payload) {
      const list = Array.isArray(payload?.standards) ? payload.standards.map(normalizeStandard).filter(Boolean) : []
      for (const std of list) {
        upsertStandard(state, std)
      }
      state.eval27 = eval27FromStandards(state.standards)
      return state
    },

    setValue(state, payload) {
      const strategyId = str(payload?.strategyId).trim()
      const stock = str(payload?.stock).trim()
      const key = str(payload?.key).trim()
      if (!strategyId || !stock || !key) throw bad('参数不完整')
      if (!state.values[strategyId]) state.values[strategyId] = {}
      if (!state.values[strategyId][stock]) state.values[strategyId][stock] = {}
      const raw = payload?.value
      if (raw === '' || raw === null || raw === undefined) delete state.values[strategyId][stock][key]
      else state.values[strategyId][stock][key] = typeof raw === 'number' ? raw : String(raw).slice(0, 200)
      return state
    }
  }

  async function theoryHandler(req, res) {
    if (!sameOrigin(req)) { send(res, 403, { ok: false, error: '跨站请求被拒绝' }); return }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_THEORY.length) || '/'
    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        theory.datasets = dbLoadDatasets({ withRows: false })
        theory.dataFolder = dataFolder
        theory.dbFile = dbFile
        send(res, 200, { ok: true, dataDir, theory })
        return
      }
      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const action = theoryActions[str(body?.type)]
        if (!action) { send(res, 400, { ok: false, error: '未知操作' }); return }
        theory = await action(theory, isObject(body.payload) ? body.payload : {})
        theory.datasets = dbLoadDatasets({ withRows: false })
        theory.eval27 = eval27FromStandards(theory.standards)
        persistTheory(Object.assign({}, theory, { datasets: [], dbInfo: null, lastQuery: null, lastScan: null, dataFolder: '', aiDraft: null, netProbe: null, dataset: null }))
        send(res, 200, { ok: true, theory })
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_THEORY, handler: theoryHandler }))

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler }))
  ctx.logger?.info?.(`positions: data dir ${dataDir}`)
}
