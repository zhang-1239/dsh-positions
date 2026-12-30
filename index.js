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
import { setDefaultResultOrder } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
// 东方财富的部分 IPv6 节点会连上后立刻断开（ECONNRESET/UND_ERR_SOCKET），
// 让本进程优先解析 IPv4，避免 fetch 默认优先走 v6。
try { setDefaultResultOrder('ipv4first') } catch { /* ignore */ }
import { DatabaseSync } from 'node:sqlite'
import { spawn, spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import seed from './seed.js'
import {
  MARKET_VERSION,
  defaultMarketConfig,
  normalizeMarketConfig,
  configHash,
  evaluateMarketEnv,
  buildEnvHistory,
  resolveFilter,
  marketAllowsEntry,
  marketEnvForEntry
} from './regime.js'

const ROUTE = '/positions'
const ROUTE_THEORY = '/theory'
const ROUTE_MARKET = '/market'
const MAX_BODY_BYTES = 32 * 1024 * 1024
// 历史回测最多保留多少条；每条含逐笔明细，无限保留会让 theory.json 一直变大
const BACKTEST_KEEP = 500
function normalizeEntryMode(value) {
  return value === 'same' || value === 'nextClose' ? value : 'next'
}
function normalizeHoldDaysList(raw, fallback) {
  const base = Number.isFinite(Number(fallback)) ? Math.max(0, Math.min(1000000, Math.round(Number(fallback)))) : 0
  const list = (Array.isArray(raw) ? raw : [])
    .map((n) => Math.round(Number(n)))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 1000000)
  const uniq = Array.from(new Set(list)).sort((a, b) => a - b)
  return uniq.length ? uniq : [base]
}
const HERE = dirname(fileURLToPath(import.meta.url))
// 「持仓」表是持仓成本台的只读镜像：不能删、不能直接改（每次持仓变动会整表重建）
const POSITIONS_LOCKED = '「持仓」表由持仓成本台自动生成：数据跟着持仓页走，不能直接改或删；改数据请回持仓页记一笔，改表头请用持仓页的「表头管理」'

export const inject = ['webServer', 'llm', 'agentDefaultModel', 'attachments']

// 给测试用（不改运行时行为）
export const __test = {
  buildAiPrompt,
  buildAiBoardPrompt,
  parseAiBoardCell,
  normalizeOutputSections,
  tradeTimeOf,
  evalStockExpr,
  evalConditionExpr,
  stockCalcVars,
  metricsFromReturns,
  defaultMarketConfig,
  normalizeMarketConfig,
  configHash,
  evaluateMarketEnv,
  buildEnvHistory,
  resolveFilter,
  marketEnvForEntry,
  marketAllowsEntry,
  marketBarsFromDataset,
  setAiFetch: (fn) => { aiFetchOverride = typeof fn === 'function' ? fn : null }
}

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
  const side = (() => {
    if (sideRaw === '卖出' || sideRaw === '卖') return '卖出'
    if (sideRaw === '买入' || sideRaw === '买') return '买入'
    // 股息红利差异扣税 / 红利税 / 红利补税：都按红利税处理（增加成本）
    if (/扣税|红利税|分红税|补税|差异税|所得税/.test(sideRaw) || sideRaw === '税') return '红利税'
    if (['分红', '红利', '股息', '派息'].includes(sideRaw) || /^股息红利/.test(sideRaw)) return '分红'
    return null
  })()
  if (!side) return null
  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''
  const groupId = /^[A-Za-z0-9_-]{1,24}$/.test(String(raw.groupId || '')) ? String(raw.groupId) : ''
  const groupLabel = str(raw.groupLabel).slice(0, 12)
  const waveId = /^[A-Za-z0-9_-]{1,40}$/.test(str(raw.waveId)) ? str(raw.waveId) : ''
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
  if (waveId) record.waveId = waveId
  if (raw.feeOverride !== undefined && raw.feeOverride !== null && raw.feeOverride !== '') {
    const fee = num(raw.feeOverride, NaN)
    if (Number.isFinite(fee) && fee >= 0) record.feeOverride = fee
  }
  return record
}

function normalizeDividendSettings(raw) {
  const obj = isObject(raw) ? raw : {}
  let start = Math.round(num(obj.yearStart, 2025))
  let end = Math.round(num(obj.yearEnd, 2033))
  if (!Number.isFinite(start) || start < 2000 || start > 2100) start = 2025
  if (!Number.isFinite(end) || end < 2000 || end > 2100) end = 2033
  if (start > end) {
    const temp = start
    start = end
    end = temp
  }
  if (end - start > 40) end = Math.min(2100, start + 40)
  return { yearStart: start, yearEnd: end }
}

// 股票自己的分红参数：每 10 股预计分红、按年手填的计划浮盈股数、年度分红/红利税手填值、波次。
function normalizeStockDividend(raw) {
  const obj = isObject(raw) ? raw : {}
  const per10 = Math.max(0, Math.min(1000000, num(obj.per10, 0)))
  const plan = {}
  if (isObject(obj.plan)) {
    for (const key of Object.keys(obj.plan).slice(0, 80)) {
      const year = Math.round(Number(key))
      const value = Number(obj.plan[key])
      if (!Number.isFinite(year) || year < 2000 || year > 2100) continue
      if (Number.isFinite(value) && value >= 0) plan[String(year)] = Math.min(value, 1000000000)
    }
  }
  const annual = {}
  if (isObject(obj.annual)) {
    for (const key of Object.keys(obj.annual).slice(0, 80)) {
      const year = Math.round(Number(key))
      if (!Number.isFinite(year) || year < 2000 || year > 2100) continue
      const item = obj.annual[key]
      if (!isObject(item)) continue
      const cell = {}
      for (const field of ['interest', 'tax']) {
        if (!Object.prototype.hasOwnProperty.call(item, field)) continue
        const value = Number(item[field])
        if (Number.isFinite(value) && value >= 0) cell[field] = Math.min(value, 1000000000000)
      }
      if (Object.keys(cell).length) annual[String(year)] = cell
    }
  }
  const waves = []
  const seen = new Set()
  for (const item of Array.isArray(obj.waves) ? obj.waves.slice(0, 200) : []) {
    if (!isObject(item)) continue
    let id = str(item.id).trim()
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) {
      let n = waves.length + 1
      do { id = 'w' + n; n++ } while (seen.has(id))
    }
    seen.add(id)
    const status = item.status === 'closed' ? 'closed' : 'open'
    waves.push({
      id,
      label: (str(item.label).trim() || ('第' + (waves.length + 1) + '轮')).replace(/波$/, '轮').slice(0, 20),
      status,
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(str(item.startDate)) ? str(item.startDate) : '',
      endDate: status === 'closed' && /^\d{4}-\d{2}-\d{2}$/.test(str(item.endDate)) ? str(item.endDate) : '',
      offsetOpening: item.offsetOpening !== false,
      createdAt: str(item.createdAt).slice(0, 40)
    })
  }
  return { per10, plan, annual, waves, hidden: obj.hidden === true }
}

function normalizeStock(raw) {
  if (!isObject(raw) || !str(raw.name).trim()) return null
  const dividend = normalizeStockDividend(raw.dividend)
  const waveIds = new Set(dividend.waves.map((w) => w.id))
  const records = Array.isArray(raw.records) ? raw.records.map(normalizeRecord).filter(Boolean) : []
  for (const record of records) {
    if (record.waveId && !waveIds.has(record.waveId)) delete record.waveId
  }
  return {
    name: str(raw.name).trim(),
    code: str(raw.code).replace(/\D/g, '').slice(0, 8),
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
    dividend,
    records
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
  const positionsFields = Array.isArray(state.positionsFields)
    ? state.positionsFields.filter(isObject).map((f, i) => ({
        key: /^pf-[A-Za-z0-9_-]{1,24}$/.test(str(f.key)) ? str(f.key) : 'pf-' + (i + 1),
        label: str(f.label).slice(0, 20),
        desc: str(f.desc).slice(0, 300),
        formula: str(f.formula).slice(0, 300),
        expr: str(f.expr).slice(0, 200),
        unit: str(f.unit).slice(0, 6),
        history: Array.isArray(f.history)
          ? f.history.filter(isObject).map((h) => ({ at: str(h.at), text: str(h.text).slice(0, 200) })).filter((h) => h.text).slice(-20)
          : []
      })).filter((f) => f.label).slice(0, 20)
    : []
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
    dividend: normalizeDividendSettings(state.dividend),
    charts,
    columns,
    positionsFields,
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
  const buf = readFileSync(filePath)
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b
  const isOle = buf.length > 7 && buf[0] === 0xd0 && buf[1] === 0xcf
  let lines
  if ((ext === '.xlsx' || ext === '.xlsm') && isZip) {
    lines = parseXlsx(buf)
  } else if (isOle) {
    throw bad('这是旧版 .xls 格式，请在 Excel/同花顺里另存为 .xlsx 或 .csv 再导入')
  } else {
    // 扩展名写成 .xlsx、实际是 CSV/TSV 的情况（同花顺常见），按文本解析
    const text = decodeTextBuffer(buf).replace(/^\uFEFF/, '')
    lines = text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim())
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

// 从「时间/日期」列解析 as-of 日期（YYYY-MM-DD），解析不到返回空串
function dateFromTableCells(header, cells) {
  const timeIndex = (header || []).findIndex((h) => /时间|日期/.test(h))
  const raw = timeIndex >= 0 ? String((cells || [])[timeIndex] || '') : ''
  const hit = raw.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  return hit ? hit[1] + '-' + String(hit[2]).padStart(2, '0') + '-' + String(hit[3]).padStart(2, '0') : ''
}

// 交易时间：优先用「时间」列里的时分；同花顺导出常常只有「2026-10-12,一」这种日期+星期，
// 这时优先用「分钟号」列，没有分钟号就按当天第几根 K 线（row.ordinal）推算 HH:MM
function tradeTimeOf(row, timeField, minuteField) {
  const raw = timeField ? String(row.values[timeField.key] || '') : ''
  if (/\d{1,2}:\d{2}/.test(raw)) return raw
  const day = String(row.date || raw.slice(0, 10) || '').slice(0, 10)
  if (!day) return raw
  let n = minuteField ? Number(row.values[minuteField.key]) : NaN
  if (!Number.isFinite(n) || n <= 0) n = Number(row.ordinal)
  if (!Number.isFinite(n) || n <= 0) return raw || day
  const p = (x) => String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0')
  const idx = Math.round(n) - 1
  const mins = idx < 120 ? 9 * 60 + 30 + idx : 13 * 60 + (idx - 120)
  return day + ' ' + p(mins)
}

// 自定义字段的计算规则：只支持 + - * / 和括号、数字、变量名（中文变量也行）
function evalStockExpr(expr, vars) {
  const tokens = String(expr || '').match(/[\u4e00-\u9fa5A-Za-z_][\u4e00-\u9fa5A-Za-z0-9_]*|\d+(?:\.\d+)?|[+\-*/()]/g)
  if (!tokens || !tokens.length) return null
  let pos = 0
  const peek = () => tokens[pos]
  const take = () => tokens[pos++]
  const parseExpr = () => {
    let v = parseTerm()
    while (peek() === '+' || peek() === '-') {
      const op = take()
      const r = parseTerm()
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  const parseTerm = () => {
    let v = parseFactor()
    while (peek() === '*' || peek() === '/') {
      const op = take()
      const r = parseFactor()
      v = op === '*' ? v * r : (r === 0 ? NaN : v / r)
    }
    return v
  }
  const parseFactor = () => {
    const t = take()
    if (t === undefined) return NaN
    if (t === '(') {
      const v = parseExpr()
      if (take() !== ')') return NaN
      return v
    }
    if (t === '-') return -parseFactor()
    if (t === '+') return parseFactor()
    if (/^\d/.test(t)) return Number(t)
    const v = Number(vars ? vars[t] : NaN)
    return Number.isFinite(v) ? v : NaN
  }
  const out = parseExpr()
  if (pos !== tokens.length) return null
  return Number.isFinite(out) ? Math.round(out * 10000) / 10000 : null
}

// 策略卡条件「计算类」右侧值：仅支持 + - * /、括号、数字、字段名（中文/带 % 的字段名也可）
// 变量表 vars 里给的是字段名/字段key → 数值；未知字段或算不出来返回 null
function evalConditionExpr(expr, vars) {
  const src = String(expr || '').replace(/×/g, '*').replace(/÷/g, '/')
  if (!src.trim()) return null
  const names = Object.keys(vars || {}).filter((k) => k).sort((a, b) => b.length - a.length)
  const tokens = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i += 1; continue }
    if ('+-*/()'.includes(ch)) { tokens.push(ch); i += 1; continue }
    const numMatch = src.slice(i).match(/^\d+(?:\.\d+)?/)
    if (numMatch) { tokens.push(numMatch[0]); i += numMatch[0].length; continue }
    const nameHit = names.find((name) => src.startsWith(name, i))
    if (nameHit) { tokens.push(nameHit); i += nameHit.length; continue }
    return null
  }
  if (!tokens.length) return null
  let pos = 0
  const peek = () => tokens[pos]
  const take = () => tokens[pos++]
  const parseExpr = () => {
    let v = parseTerm()
    while (peek() === '+' || peek() === '-') {
      const op = take()
      const r = parseTerm()
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  const parseTerm = () => {
    let v = parseFactor()
    while (peek() === '*' || peek() === '/') {
      const op = take()
      const r = parseFactor()
      v = op === '*' ? v * r : (r === 0 ? NaN : v / r)
    }
    return v
  }
  const parseFactor = () => {
    const t = take()
    if (t === undefined) return NaN
    if (t === '(') {
      const v = parseExpr()
      if (take() !== ')') return NaN
      return v
    }
    if (t === '-') return -parseFactor()
    if (t === '+') return parseFactor()
    if (/^\d/.test(t)) return Number(t)
    if (!vars || !Object.prototype.hasOwnProperty.call(vars, t)) return NaN
    const v = Number(vars[t])
    return Number.isFinite(v) ? v : NaN
  }
  const out = parseExpr()
  if (pos !== tokens.length) return null
  return Number.isFinite(out) ? out : null
}

// 每只股票能用的变量（按全部成交重放出最新累计）
function stockCalcVars(stock) {
  let qty = 0
  let invest = 0
  for (const r of (stock && stock.records) || []) {
    const price = Number(r.price) || 0
    const q = Number(r.qty) || 0
    const fee = Number(r.fee) || 0
    if (r.side === '买入') { qty += q; invest += price * q + fee }
    else if (r.side === '卖出') { qty -= q; invest -= price * q - fee }
    else { invest += Number(r.amount) || 0 }
  }
  const price = Number(stock && stock.price) || 0
  const cost = qty > 0 ? invest / qty : 0
  const market = price * qty
  const profit = market - invest
  return {
    现价: price,
    数量: qty,
    累计数量: qty,
    累计投入: Math.round(invest * 100) / 100,
    累计成本: Math.round(cost * 1000) / 1000,
    市值: Math.round(market * 100) / 100,
    盈亏: Math.round(profit * 100) / 100,
    收益率: invest > 0 ? Math.round((profit / invest) * 10000) / 100 : 0
  }
}

// 给每根 K 线标上「当天第几根」（分钟号缺值时用它推时间）
function addRowOrdinals(rows) {
  const count = new Map()
  for (const row of rows || []) {
    const day = String(row.date || '').slice(0, 10)
    const k = (count.get(day) || 0) + 1
    count.set(day, k)
    row.ordinal = k
  }
  return rows
}

function datasetFromTable(filePath, name, table) {
  const fields = table.header.map((label, i) => {
    const values = table.rows.map((r) => r[i]).filter((v) => v !== undefined && v !== '')
    const numeric = values.length > 0 && values.every((v) => numericCell(v) !== null)
    return { key: 'f' + (i + 1), label: label || ('列' + (i + 1)), type: numeric ? 'number' : 'text', unit: '', options: [] }
  })
  const dateOfCells = (cells) => dateFromTableCells(table.header, cells)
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

/* ------------------------------------------------------------ 分红账本 */

function ensureStockDividend(stock) {
  if (!isObject(stock.dividend)) stock.dividend = { per10: 0, plan: {}, annual: {}, waves: [] }
  if (!Number.isFinite(Number(stock.dividend.per10))) stock.dividend.per10 = 0
  if (!isObject(stock.dividend.plan)) stock.dividend.plan = {}
  if (!isObject(stock.dividend.annual)) stock.dividend.annual = {}
  if (!Array.isArray(stock.dividend.waves)) stock.dividend.waves = []
  return stock.dividend
}

function newWaveId(waves) {
  let id = ''
  do {
    id = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  } while (waves.some((w) => w.id === id))
  return id
}

// 合并两只股票时，把源股票的波次和计划一起带过来；波次 id 冲突就换新 id。
function mergeStockDividend(dst, src) {
  const a = ensureStockDividend(dst)
  const b = ensureStockDividend(src)
  if (!a.per10 && b.per10) a.per10 = b.per10
  a.hidden = a.hidden === true && b.hidden === true
  for (const year of Object.keys(b.plan || {})) {
    if (a.plan[year] === undefined) a.plan[year] = b.plan[year]
  }
  for (const year of Object.keys(b.annual || {})) {
    if (!isObject(a.annual[year])) a.annual[year] = {}
    for (const field of ['interest', 'tax']) {
      if (a.annual[year][field] === undefined && b.annual[year][field] !== undefined) {
        a.annual[year][field] = b.annual[year][field]
      }
    }
  }
  const idMap = new Map()
  for (const wave of b.waves) {
    let id = wave.id
    if (a.waves.some((w) => w.id === id)) id = newWaveId(a.waves)
    idMap.set(wave.id, id)
    a.waves.push(Object.assign({}, wave, { id }))
  }
  a.waves.sort((x, y) => String(x.startDate || '').localeCompare(String(y.startDate || '')))
  for (const record of src.records || []) {
    if (!record.waveId) continue
    if (idMap.has(record.waveId)) record.waveId = idMap.get(record.waveId)
    else delete record.waveId
  }
}

const actions = {
  addTrade(state, payload) {
    const name = str(payload?.name).trim()
    const record = normalizeRecord(payload)
    if (!name) throw bad('缺少股票名称')
    if (!record) throw bad('成交记录不完整（日期/方向/价格/数量）')
    let stock = findStock(state, name)
    if (!stock) {
      stock = { name, group: str(payload?.group).trim(), price: 0, dayPnl: 0, records: [], dividend: { per10: 0, plan: {}, annual: {}, waves: [], hidden: false } }
      state.stocks.push(stock)
    }
    const dividend = ensureStockDividend(stock)
    if (record.side === '买入' || record.side === '卖出') {
      const requested = str(payload?.waveId).trim()
      if (requested) {
        const targetWave = dividend.waves.find((w) => w.id === requested)
        if (!targetWave) throw bad('找不到这一轮')
        if (targetWave.status === 'closed') throw bad('这一轮已结束，请重新打开或新开一轮')
        record.waveId = requested
      } else {
        const open = dividend.waves.filter((w) => w.status !== 'closed').slice(-1)[0]
        // 只把波次开始日期之后的成交自动归进去，避免导入旧历史时误归到当前波。
        if (open && (!open.startDate || record.date >= open.startDate)) record.waveId = open.id
        else delete record.waveId
      }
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

  // 数据库「持仓」表的自定义字段：存在持仓 state 上，镜像表重建时会带上（值取每只股票的 fields）
  addPositionsField(state, payload) {
    const label = str(payload?.label).trim().slice(0, 20)
    if (!label) throw bad('字段名不能为空')
    const list = state.positionsFields || []
    if (list.some((f) => f.label === label)) throw bad('已经有这个字段：' + label)
    if (list.length >= 20) throw bad('自定义字段最多 20 个')
    const field = {
      key: 'pf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
      label
    }
    state.positionsFields = list.concat([field])
    // 顺手加进持仓页表头：加完就能在持仓页每只股票里填值
    if (!state.columns.some((c) => c.key === field.key || c.label === field.label)) {
      state.columns.push({ key: field.key, label: field.label, builtin: false, desc: '来自数据库「持仓」表', visible: true })
    }
    return state
  },
  deletePositionsField(state, payload) {
    const key = str(payload?.key).trim()
    if (!key) throw bad('缺少字段 key')
    state.positionsFields = (state.positionsFields || []).filter((f) => f.key !== key)
    return state
  },
  // 数据库持仓表的自定义字段：写释义 / 公式（自动记调整记录）
  savePositionsFieldMeta(state, payload) {
    const key = str(payload?.key).trim()
    const field = (state.positionsFields || []).find((f) => f.key === key)
    if (!field) throw bad('找不到这个字段')
    const desc = str(payload?.desc).slice(0, 300)
    const formula = str(payload?.formula).slice(0, 300)
    const expr = str(payload?.expr).slice(0, 200)
    const unit = str(payload?.unit).slice(0, 6)
    const changes = []
    if (desc !== str(field.desc)) changes.push('释义改为：' + (desc || '（空）'))
    if (formula !== str(field.formula)) changes.push('公式改为：' + (formula || '（空）'))
    if (expr !== str(field.expr)) changes.push('计算规则改为：' + (expr || '（空）'))
    if (unit !== str(field.unit)) changes.push('单位改为：' + (unit || '（空）'))
    field.desc = desc
    field.formula = formula
    field.expr = expr
    field.unit = unit
    field.history = (Array.isArray(field.history) ? field.history : []).concat(
      changes.length ? [{ at: new Date().toISOString(), text: changes.join('；').slice(0, 200) }] : []
    ).slice(-20)
    return state
  },
  // 表头管理里的「从数据库持仓表刷新字段」：把自定义字段补进持仓页表头（只加不删）
  syncColumnsFromPositions(state) {
    const fields = (state.positionsFields || []).filter((f) => f && f.label)
    const added = []
    for (const f of fields) {
      if (state.columns.some((c) => c.key === f.key || c.label === f.label)) continue
      state.columns.push({ key: f.key, label: f.label, builtin: false, desc: '来自数据库「持仓」表', visible: true })
      added.push(f.label)
    }
    state.lastColumnSync = { added, at: new Date().toISOString() }
    return state
  },

  // 股票改名（分组管理里用）；目标名已存在就报错，避免误覆盖
  renameStock(state, payload) {
    const from = str(payload?.from).trim()
    const to = str(payload?.to).trim().slice(0, 40)
    if (!from || !to) throw bad('缺少股票名称')
    if (from === to) return state
    const stock = (state.stocks || []).find((x) => x.name === from)
    if (!stock) throw bad('找不到这只股票：' + from)
    if ((state.stocks || []).some((x) => x.name === to)) throw bad('已经有叫「' + to + '」的股票了，用「合并」')
    stock.name = to
    return state
  },
  // 合并两只股票（把 from 的成交并进 to，然后删掉 from）
  mergeStocks(state, payload) {
    const from = str(payload?.from).trim()
    const to = str(payload?.to).trim()
    if (!from || !to || from === to) throw bad('合并的两个名字要不一样')
    const src = (state.stocks || []).find((x) => x.name === from)
    const dst = (state.stocks || []).find((x) => x.name === to)
    if (!src) throw bad('找不到要合并掉的股票：' + from)
    if (!dst) throw bad('找不到目标股票：' + to)
    const srcOpen = ensureStockDividend(src).waves.some((w) => w.status !== 'closed')
    const dstOpen = ensureStockDividend(dst).waves.some((w) => w.status !== 'closed')
    if (srcOpen && dstOpen) throw bad('两只股票都有进行中的轮次，先在分红账本结束其中一轮再合并')
    mergeStockDividend(dst, src)
    dst.records = (dst.records || []).concat(src.records || [])
      .sort((a, b) => String((a.date || '') + (a.time || '')).localeCompare(String((b.date || '') + (b.time || ''))))
    if (!dst.code && src.code) dst.code = src.code
    state.stocks = state.stocks.filter((x) => x.name !== from)
    return state
  },
  // 给股票挂上东财代码
  setStockCode(state, payload) {
    const name = str(payload?.name).trim()
    const stock = (state.stocks || []).find((x) => x.name === name)
    if (!stock) throw bad('找不到这只股票：' + name)
    stock.code = str(payload?.code).replace(/\D/g, '').slice(0, 8)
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

  addWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    if (dividend.waves.some((w) => w.status !== 'closed')) throw bad('这只股票已有一轮在进行中，先结束它')
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(payload?.date))
      ? str(payload.date)
      : new Date().toISOString().slice(0, 10)
    let boundary = ''
    for (const w of dividend.waves) {
      const b = w.status === 'closed' ? (w.endDate || w.startDate) : w.startDate
      if (b && b > boundary) boundary = b
    }
    if (boundary && date < boundary) throw bad('开始日期不能早于上一轮的结束日期')
    dividend.waves.push({
      id: newWaveId(dividend.waves),
      label: str(payload?.label).trim().slice(0, 20) || ('第' + (dividend.waves.length + 1) + '轮'),
      status: 'open',
      startDate: date,
      endDate: '',
      createdAt: new Date().toISOString()
    })
    return state
  },

  closeWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const wave = dividend.waves.find((w) => w.id === str(payload?.id).trim())
    if (!wave) throw bad('找不到这一轮')
    if (wave.status === 'closed') return state
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(payload?.date))
      ? str(payload.date)
      : new Date().toISOString().slice(0, 10)
    if (wave.startDate && date < wave.startDate) throw bad('结束日期不能早于开始日期')
    const lastTradeDate = (stock.records || [])
      .filter((r) => r.waveId === wave.id && (r.side === '买入' || r.side === '卖出'))
      .map((r) => r.date)
      .filter(Boolean)
      .sort()
      .pop()
    if (lastTradeDate && date < lastTradeDate) throw bad('结束日期不能早于这一轮最后一笔成交日期')
    wave.status = 'closed'
    wave.endDate = date
    return state
  },

  reopenWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const wave = dividend.waves.find((w) => w.id === str(payload?.id).trim())
    if (!wave) throw bad('找不到这一轮')
    if (wave.status !== 'closed') return state
    if (dividend.waves.some((w) => w.id !== wave.id && w.status !== 'closed')) {
      throw bad('这只股票已有一轮在进行中，先结束它')
    }
    wave.status = 'open'
    wave.endDate = ''
    return state
  },

  deleteWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const id = str(payload?.id).trim()
    if (!dividend.waves.some((w) => w.id === id)) throw bad('找不到这一轮')
    dividend.waves = dividend.waves.filter((w) => w.id !== id)
    for (const record of stock.records || []) {
      if (record.waveId === id) delete record.waveId
    }
    return state
  },

  renameWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const wave = dividend.waves.find((w) => w.id === str(payload?.id).trim())
    if (!wave) throw bad('找不到这一轮')
    const label = str(payload?.label).trim().slice(0, 20)
    if (!label) throw bad('轮次名称不能为空')
    wave.label = label
    return state
  },

  // 把还没归波的买入/卖出记录收进一波；已经有进行中的波就并进去，否则新建「历史轮次」。
  claimUnassignedRecords(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const records = (stock.records || []).filter((r) => (r.side === '买入' || r.side === '卖出') && !r.waveId)
    if (!records.length) throw bad('没有未分轮次的买入/卖出记录')
    const dates = records.map((r) => r.date).filter(Boolean).sort()
    let wave = dividend.waves.filter((w) => w.status !== 'closed').slice(-1)[0]
    if (!wave) {
      wave = {
        id: newWaveId(dividend.waves),
        label: '历史轮次',
        status: 'open',
        startDate: dates[0] || new Date().toISOString().slice(0, 10),
        endDate: '',
        createdAt: new Date().toISOString()
      }
      dividend.waves.push(wave)
    } else if (dates.length && (!wave.startDate || dates[0] < wave.startDate)) {
      // 归入的旧成交比当前波开始日还早，把开始日往前挪，卡片日期才和明细一致。
      wave.startDate = dates[0]
    }
    for (const record of records) record.waveId = wave.id
    return state
  },

  // 只把选中的几笔未分波成交建成一波，或者并入当前进行中的波，方便拆分历史轮次次。
  assignRecordsToWave(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const indexes = Array.isArray(payload?.indexes)
      ? Array.from(new Set(payload.indexes.map((i) => Math.round(Number(i))).filter((i) => Number.isInteger(i) && i >= 0 && i < stock.records.length)))
      : []
    if (!indexes.length) throw bad('先勾选要归入轮次的成交记录')
    for (const index of indexes) {
      const record = stock.records[index]
      if (!record || (record.side !== '买入' && record.side !== '卖出')) throw bad('只能归入买入/卖出记录')
      if (record.waveId) throw bad('选中的成交里已经归入轮次的，请只选未分轮次的记录')
    }
    const requested = str(payload?.waveId).trim()
    let wave = null
    if (requested) {
      wave = dividend.waves.find((w) => w.id === requested)
      if (!wave) throw bad('找不到这一轮')
      if (wave.status === 'closed') throw bad('这一轮已结束，请重新打开或新开一轮')
    } else {
      const dates = indexes.map((i) => stock.records[i].date).filter(Boolean).sort()
      wave = {
        id: newWaveId(dividend.waves),
        label: '第' + (dividend.waves.length + 1) + '轮',
        status: 'open',
        startDate: dates[0] || new Date().toISOString().slice(0, 10),
        endDate: '',
        createdAt: new Date().toISOString()
      }
      dividend.waves.push(wave)
    }
    for (const index of indexes) {
      const record = stock.records[index]
      record.waveId = wave.id
      if (record.date && (!wave.startDate || record.date < wave.startDate)) wave.startDate = record.date
    }
    return state
  },

  // 把记录移出所在轮次，回到「未分轮次」
  unassignRecords(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const indexes = Array.isArray(payload?.indexes)
      ? Array.from(new Set(payload.indexes.map((i) => Math.round(Number(i))).filter((i) => Number.isInteger(i) && i >= 0 && i < stock.records.length)))
      : []
    for (const index of indexes) {
      const record = stock.records[index]
      if (record && record.waveId) delete record.waveId
    }
    return state
  },

  setWaveOffset(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const dividend = ensureStockDividend(stock)
    const wave = dividend.waves.find((w) => w.id === str(payload?.id).trim())
    if (!wave) throw bad('找不到这一轮')
    wave.offsetOpening = payload?.on !== false
    return state
  },

  setDividendPer10(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const value = Number(payload?.per10)
    if (!Number.isFinite(value) || value < 0) throw bad('每 10 股预计分红要填非负数字')
    ensureStockDividend(stock).per10 = Math.min(value, 1000000)
    return state
  },

  setDividendPlan(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const year = Math.round(Number(payload?.year))
    if (!Number.isFinite(year) || year < 2000 || year > 2100) throw bad('年份不对')
    const dividend = ensureStockDividend(stock)
    const raw = payload?.value
    if (raw === '' || raw === null || raw === undefined) {
      delete dividend.plan[String(year)]
      return state
    }
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) throw bad('浮盈股数要填非负数字')
    dividend.plan[String(year)] = Math.min(value, 1000000000)
    return state
  },

  // 年度汇总表里分红、红利税的手填值。留空即删掉手填，恢复按记录合计。
  setDividendAnnual(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    const year = Math.round(Number(payload?.year))
    if (!Number.isFinite(year) || year < 2000 || year > 2100) throw bad('年份不对')
    const field = str(payload?.field).trim()
    if (field !== 'interest' && field !== 'tax') throw bad('只能修改分红或红利税')
    const dividend = ensureStockDividend(stock)
    const key = String(year)
    const entry = isObject(dividend.annual[key]) ? dividend.annual[key] : {}
    const raw = payload?.value
    if (raw === '' || raw === null || raw === undefined) {
      delete entry[field]
      if (Object.keys(entry).length) dividend.annual[key] = entry
      else delete dividend.annual[key]
      return state
    }
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) throw bad('分红和红利税金额要填非负数字')
    entry[field] = Math.min(value, 1000000000000)
    dividend.annual[key] = entry
    return state
  },

  setDividendRange(state, payload) {
    state.dividend = normalizeDividendSettings({
      yearStart: payload?.yearStart === undefined ? state.dividend?.yearStart : payload.yearStart,
      yearEnd: payload?.yearEnd === undefined ? state.dividend?.yearEnd : payload.yearEnd
    })
    return state
  },

  setDividendHidden(state, payload) {
    const name = str(payload?.name).trim()
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票：' + name)
    ensureStockDividend(stock).hidden = payload?.hidden === true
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

    const hhmmss = (value) => {
      const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(value || '').trim())
      return m ? m[1].padStart(2, '0') + ':' + m[2] + ':' + (m[3] || '00') : ''
    }
    const match = isObject(payload?.match) ? payload.match : null
    const sameAsMatch = (r) => {
      if (!r || !match) return false
      if (r.date !== match.date || r.side !== match.side) return false
      if (hhmmss(match.time) && hhmmss(r.time) !== hhmmss(match.time)) return false
      if (r.side === '分红' || r.side === '红利税') {
        return Math.abs(Number(r.amount) || 0) === Math.abs(Number(match.amount) || 0)
      }
      return Number(r.price) === Number(match.price) && Number(r.qty) === Number(match.qty)
    }
    let index = num(payload?.index, -1)
    const indexOk = index >= 0 && index < stock.records.length && (!match || sameAsMatch(stock.records[index]))
    if (!indexOk) {
      index = match ? stock.records.findIndex(sameAsMatch) : -1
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

  setGroupColor(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const groupLabel = str(payload?.groupLabel).trim()
    if (!groupLabel) throw bad('缺少分组')
    const color = String(payload?.color || '')
    const valid = /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : ''
    for (const record of stock.records) {
      if (record.groupLabel === groupLabel) record.color = valid
    }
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

async function askHarnessText(ctx, prompt, options = {}) {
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
    temperature: Number.isFinite(options.temperature) ? options.temperature : 0,
    reasoningEffort: str(options.reasoningEffort, 'off') || 'off',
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
      if (r.waveId) out.waveId = r.waveId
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
      dividend: s.dividend,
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
    groups: Array.from(new Set(state.stocks.map((s) => s.group).filter(Boolean))),
    dividend: state.dividend,
    dividendStocks: state.stocks.reduce((acc, s, i) => {
      acc[sids.get(s.name) || ('s' + (i + 1))] = s.dividend
      return acc
    }, {})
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
      if (r.waveId) out.waveId = r.waveId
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
        dividend: s.dividend || (payload.dividendStocks && payload.dividendStocks[sid]) || undefined,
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
    calc,
    dividend: payload.dividend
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
const CONDITION_DEFAULT_UNITS = {
  涨幅: '%', 振幅: '%', '换手%': '%', 日内开涨幅: '%', 每日开涨幅: '%',
  持仓涨幅: '%', 持仓跌幅: '%', 最高浮盈: '%', 最大浮亏: '%', 回撤: '%',
  开盘: '元', 最高: '元', 最低: '元', 收盘: '元', 现价: '元', 成本价: '元', 持仓成本: '元',
  入场价: '元', 持仓最高价: '元', 持仓最低价: '元', 当日开盘价: '元', 均价线: '元',
  MA5: '元', MA10: '元', MA20: '元', MA60: '元', 总手: '手', 量均20: '手',
  持有根数: '根', 成交次数: '次'
}
function defaultConditionUnit(field) {
  return CONDITION_DEFAULT_UNITS[str(field).trim()] || ''
}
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

function standardInvolved(standards, std) {
  const out = []
  const walk = (s2) => {
    if (!s2 || out.some((x) => x.id === s2.id)) return
    out.push(s2)
    for (const inp of s2.inputs || []) if (inp.type === 'standard' && inp.ref) walk((standards || []).find((x) => x.id === inp.ref))
  }
  walk(std)
  return out
}

// 字段标准的输入列 → 当前表列（先 inputMap，再 label 精确，再去空格/%/括号/结尾「率」的模糊匹配；「行业」找不到时跳过用默认阈值）
function standardInputMapping(standards, ds, std) {
  const involved = standardInvolved(standards, std)
  const leafLabel = {}
  for (const s2 of involved) for (const inp of s2.inputs || []) if (inp.type !== 'standard') leafLabel[inp.key] = inp.label || inp.key
  const fields = ds.fields || []
  const norm = (v) => String(v === undefined || v === null ? '' : v).replace(/[%％\s（）()]/g, '').replace(/率$/, '')
  const mapping = {}
  for (const key of Object.keys(leafLabel)) {
    const label = leafLabel[key]
    let fk = str((ds.inputMap || {})[key]).trim()
    if (fk && !fields.some((f) => f.key === fk)) fk = ''
    if (!fk) {
      let hit = fields.find((f) => f.label === label)
      if (!hit) hit = fields.find((f) => norm(f.label) && norm(f.label) === norm(label))
      if (hit) fk = hit.key
    }
    if (!fk) {
      if (label === '行业' || key === 'industry') continue
      throw bad('找不到输入列：' + label + '（先在 ② 快速补列 或导入带这一列的数据）')
    }
    mapping[key] = fk
  }
  return { involved, mapping }
}

function validateFieldDraft(standards, std) {
  if (!std || !std.name) return '字段名称不能为空'
  if ((standards || []).some((x) => x.name === std.name)) return '已有同名字段：' + std.name + '（换个名字）'
  if (std.kind === 'band') {
    const first = (std.inputs || []).find((i) => i.type !== 'standard')
    if (!first) return '分档字段至少要有一个数值输入列'
    if (first.key === 'industry' || first.label === '行业') return '分档字段的第一个输入应该是数值列（行业列放后面）'
    if (!(std.outputs || []).length) return '分档字段至少要有一个输出'
    if (!(std.outputs || []).some((o) => o.key === 'band')) return '分档字段的输出 key 必须是 band'
    const eng = std.engine || {}
    if (eng.mode === 'constant') {
      const lo = Number(eng.thresholds && eng.thresholds.low)
      const mid = Number(eng.thresholds && eng.thresholds.mid)
      if (!Number.isFinite(lo) || !Number.isFinite(mid) || lo > mid) return '阈值需要满足 low <= mid'
    }
    return ''
  }
  if (std.kind === 'combo') {
    const refs = (std.inputs || []).filter((i) => i.type === 'standard' && i.ref)
    if (refs.length < 1) return '组合字段需要引用已有的分档字段'
    for (const r of refs) {
      const hit = (standards || []).find((x) => x.id === r.ref)
      if (!hit || hit.kind !== 'band') return '组合字段引用的分档字段不存在：' + r.ref
    }
    for (const k2 of ['volBand', 'turnBand', 'ampBand']) {
      if (!refs.some((r) => r.key === k2)) return '组合字段输入 key 需要是 volBand / turnBand / ampBand'
    }
    if (!((std.engine || {}).combos || []).length) return '组合字段缺少组合规则'
    if (!(std.outputs || []).length) return '组合字段至少要有一个输出'
    if ((std.outputs || []).some((o) => !['id', 'meaning', 'value', 'score'].includes(o.key))) return '组合字段输出 key 只能是 id / meaning / value / score'
    return ''
  }
  if (!std.logic && !std.content) return '文本字段需要写清规则/说明'
  if (!std.output) return '文本字段需要写输出名'
  return ''
}

function normalizeConditionList(list, limit) {
  return Array.isArray(list)
    ? list.filter(isObject).map((c) => {
        const field = str(c.field).trim().slice(0, 40)
        const refField = str(c.refField).trim().slice(0, 40)
        const calcExpr = str(c.calcExpr).trim().slice(0, 200)
        const refFactorRaw = Number(c.refFactor)
        const refFactor = refField && Number.isFinite(refFactorRaw) && refFactorRaw !== 0 ? refFactorRaw : 1
        const refOffset = refField ? Math.max(0, Math.min(1000, Math.round(num(c.refOffset, 0)))) : 0
        const hasUnit = Object.prototype.hasOwnProperty.call(c, 'valueUnit')
        const valueUnit = hasUnit ? str(c.valueUnit).trim().slice(0, 10) : defaultConditionUnit(field)
        const valueMode = ['fixed', 'ref', 'calc'].includes(str(c.valueMode))
          ? str(c.valueMode)
          : (calcExpr ? 'calc' : (refField ? 'ref' : 'fixed'))
        return {
          field,
          op: ['>', '<', '>=', '<=', '==', '!='].includes(str(c.op)) ? str(c.op) : '>',
          value: c.value === undefined || c.value === null ? '' : String(c.value).slice(0, 40),
          valueUnit,
          refField,
          refFactor,
          fieldOffset: Math.max(0, Math.min(1000, Math.round(num(c.fieldOffset, 0)))),
          refOffset,
          calcExpr,
          valueMode,
          enabled: c.enabled !== false
        }
      }).filter((c) => c.field).slice(0, limit || 20)
    : []
}

// 策略卡情景：单根（conditions/logic）或时序（steps：锚点 offset=0 + 后续偏移）
const CARD_SEQ_MAX_OFFSET = 1000
const CARD_SEQ_MAX_STEPS = 20

function normalizeCardGroup(raw, fallbackLogic) {
  if (!isObject(raw)) return null
  const legacyLogic = str(raw.logic) === 'or' ? 'or' : (fallbackLogic === 'or' ? 'or' : 'and')
  const legacyConditions = normalizeConditionList(raw.conditions)
  let steps = []
  if (Array.isArray(raw.steps)) {
    steps = raw.steps.filter(isObject).map((s) => ({
      offset: Math.max(0, Math.min(CARD_SEQ_MAX_OFFSET, Math.round(num(s.offset, 0)))),
      logic: str(s.logic) === 'or' ? 'or' : 'and',
      conditions: normalizeConditionList(s.conditions)
    })).filter((s) => s.conditions.length)
  }
  if (steps.length) {
    steps.sort((a, b) => a.offset - b.offset)
    if (!steps.some((s) => s.offset === 0)) {
      if (legacyConditions.length) steps.unshift({ offset: 0, logic: legacyLogic, conditions: legacyConditions })
      else steps = []
    }
    steps = steps.slice(0, CARD_SEQ_MAX_STEPS)
  }
  const useSteps = steps.length > 0
  const anchor = useSteps ? steps.find((s) => s.offset === 0) : null
  const conditions = useSteps ? anchor.conditions : legacyConditions
  if (!conditions.length) return null
  const out = { logic: useSteps ? anchor.logic : legacyLogic, conditions }
  if (useSteps) out.steps = steps
  return out
}

function cardLabel(card) {
  const entry = (card.conditions || []).length
  const exit = (card.exitConditions || []).length
  const filters = (card.filters || []).length
  if (card.action === 'sell') return '信号测试-卖出'
  if (entry && exit) return '实盘策略'
  if (entry) return '信号测试-买入'
  if (exit) return '信号测试-卖出'
  if (filters) return '过滤信号'
  return '空策略'
}

function normalizeCard(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  // 入场情景：多个「情景」，每个情景内部 且/或，任一情景满足就入场
  const rawEntryGroups = Array.isArray(raw.entryGroups)
    ? raw.entryGroups.map((g) => normalizeCardGroup(g)).filter(Boolean).slice(0, 8)
    : []
  const legacyEntry = normalizeConditionList(raw.conditions)
  const entryGroups = rawEntryGroups.length
    ? rawEntryGroups
    : (legacyEntry.length ? [{ logic: 'and', conditions: legacyEntry }] : [])
  const firstEntry = entryGroups[0] || { logic: 'and', conditions: [] }
  // 出场情景：多个「情景」，每个情景内部 且/或，任一情景满足就离场
  const rawExitGroups = Array.isArray(raw.exitGroups)
    ? raw.exitGroups.map((g) => normalizeCardGroup(g, raw.exitLogic)).filter(Boolean).slice(0, 8)
    : []
  const legacyExit = normalizeConditionList(raw.exitConditions)
  const exitGroups = rawExitGroups.length
    ? rawExitGroups
    : (legacyExit.length ? [{ logic: raw.exitLogic === 'or' ? 'or' : 'and', conditions: legacyExit }] : [])
  const firstExit = exitGroups[0] || { logic: 'and', conditions: [] }
  return {
    id: str(raw.id).trim() || 'card-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    name: name.slice(0, 60),
    tag: str(raw.tag).trim().slice(0, 20),
    mainTypes: Array.isArray(raw.mainTypes)
      ? raw.mainTypes.map((x) => str(x).trim()).filter(Boolean).slice(0, 8)
      : (str(raw.mainType).trim() ? [str(raw.mainType).trim()] : []),
    timeType: str(raw.timeType).trim().slice(0, 20),
    timeSlots: Array.isArray(raw.timeSlots)
      ? raw.timeSlots.map((x) => str(x).trim()).filter(Boolean).slice(0, 8)
      : [],
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter(isObject).map((t) => ({
          standardId: str(t.standardId).trim().slice(0, 40),
          value: str(t.value).trim().slice(0, 30)
        })).filter((t) => t.value).slice(0, 10)
      : [],
    conditions: firstEntry.conditions,
    entryGroups,
    exitConditions: firstExit.conditions,
    exitGroups,
    filters: normalizeConditionList(raw.filters),
    stopConditions: normalizeConditionList(raw.stopConditions),
    holdDays: Math.max(0, Math.min(250, Math.round(num(raw.holdDays, 30)))),
    noOvernight: raw.noOvernight === true,
    exitLogic: firstExit.logic,
    action: CARD_ACTIONS.includes(raw.action) ? raw.action : 'wait',
    ifText: str(raw.ifText).slice(0, 500),
    thenText: str(raw.thenText).slice(0, 500),
    elseText: str(raw.elseText).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

// 回测时保存当时实际执行的规则，历史记录展示和重算都以这份快照为准
function cardRuleSnapshot(card) {
  const clone = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v))
  return {
    filters: clone((card && card.filters) || []),
    entryGroups: clone((card && card.entryGroups) || []),
    exitGroups: clone((card && card.exitGroups) || []),
    stopConditions: clone((card && card.stopConditions) || []),
    exitLogic: card && card.exitLogic === 'or' ? 'or' : 'and',
    noOvernight: Boolean(card && card.noOvernight)
  }
}

const FEE_STOCK_TYPES = ['A股', 'ETF', '港股']
const FEE_MODEL_DEFAULTS = {
  'A股': { commissionPct: 0.025, stampBuyPct: 0, stampSellPct: 0.05, transferPct: 0.001, otherPct: 0 },
  'ETF': { commissionPct: 0.00601, stampBuyPct: 0, stampSellPct: 0, transferPct: 0, otherPct: 0 },
  '港股': { commissionPct: 0.03, stampBuyPct: 0.1, stampSellPct: 0.1, transferPct: 0, otherPct: 0.0105 }
}

function normalizeFeeModel(raw) {
  if (!isObject(raw)) return null
  const stockType = FEE_STOCK_TYPES.includes(str(raw.stockType)) ? str(raw.stockType) : 'A股'
  const base = FEE_MODEL_DEFAULTS[stockType]
  const pct = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback
    const n = Number(value)
    return Number.isFinite(n) ? Math.max(0, Math.min(20, n)) : fallback
  }
  return {
    stockType,
    brokerName: str(raw.brokerName).trim().slice(0, 40),
    commissionPct: pct(raw.commissionPct, base.commissionPct),
    stampBuyPct: pct(raw.stampBuyPct, base.stampBuyPct),
    stampSellPct: pct(raw.stampSellPct, base.stampSellPct),
    transferPct: pct(raw.transferPct, base.transferPct),
    otherPct: pct(raw.otherPct, base.otherPct)
  }
}

function feeRatesOfPayload(payload) {
  const model = normalizeFeeModel(payload?.feeModel)
  if (model) {
    const buyRate = (model.commissionPct + model.stampBuyPct + model.transferPct + model.otherPct) / 100
    const sellRate = (model.commissionPct + model.stampSellPct + model.transferPct + model.otherPct) / 100
    return {
      model,
      buyRate: Math.max(0, Math.min(0.5, buyRate)),
      sellRate: Math.max(0, Math.min(0.5, sellRate))
    }
  }
  const feeSide = Math.max(0, Math.min(0.05, num(payload?.feeSide, 0)))
  return { model: null, buyRate: feeSide, sellRate: feeSide }
}

function ruleCondSignature(c) {
  return JSON.stringify({
    field: str(c && c.field),
    op: str(c && c.op),
    value: c && c.value !== undefined && c.value !== null ? String(c.value) : '',
    valueUnit: c && c.valueUnit !== undefined && c.valueUnit !== null ? String(c.valueUnit) : '',
    fieldOffset: Math.max(0, Math.round(num(c && c.fieldOffset, 0))),
    refField: str(c && c.refField),
    refOffset: Math.max(0, Math.round(num(c && c.refOffset, 0))),
    refFactor: Number.isFinite(Number(c && c.refFactor)) && Number(c.refFactor) !== 0 ? Number(c.refFactor) : 1,
    calcExpr: str(c && c.calcExpr).trim(),
    valueMode: ['fixed', 'ref', 'calc'].includes(str(c && c.valueMode)) ? str(c.valueMode) : '',
    enabled: !(c && c.enabled === false)
  })
}

function ruleLeafSignatures(snapshot) {
  const s = isObject(snapshot) ? snapshot : {}
  const out = {}
  const add = (path, sig) => { out[path] = sig }
  const conds = (list, prefix) => {
    (Array.isArray(list) ? list : []).forEach((c, i) => add(prefix + ':c:' + i, ruleCondSignature(c)))
  }
  ;(Array.isArray(s.filters) ? s.filters : []).forEach((c, i) => add('filters:' + i, ruleCondSignature(c)))
  for (const section of ['entry', 'exit']) {
    const groups = Array.isArray(s[section + 'Groups']) ? s[section + 'Groups'] : []
    groups.forEach((g, gi) => {
      if (!isObject(g)) return
      add(section + ':' + gi + ':logic', JSON.stringify(str(g.logic) === 'or' ? 'or' : 'and'))
      const steps = Array.isArray(g.steps) && g.steps.length ? g.steps : null
      if (steps) {
        steps.forEach((step, si) => {
          if (!isObject(step)) return
          add(section + ':' + gi + ':step:' + si + ':meta', JSON.stringify({
            offset: Math.max(0, Math.round(num(step.offset, 0))),
            logic: str(step.logic) === 'or' ? 'or' : 'and'
          }))
          conds(step.conditions, section + ':' + gi + ':step:' + si)
        })
      } else {
        conds(g.conditions, section + ':' + gi)
      }
    })
  }
  ;(Array.isArray(s.stopConditions) ? s.stopConditions : []).forEach((c, i) => add('stop:' + i, ruleCondSignature(c)))
  if (s.noOvernight !== undefined) add('stop:noOvernight', s.noOvernight ? '1' : '0')
  return out
}

function ruleDiffOf(base, next) {
  if (!isObject(base)) return null
  const a = ruleLeafSignatures(base)
  const b = ruleLeafSignatures(next)
  const changed = Object.keys(b).filter((k) => a[k] !== b[k])
  const removed = Object.keys(a).filter((k) => !(k in b))
  return { changed, removed }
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

function normalizeFieldMeta(raw) {
  if (!isObject(raw)) return null
  const desc = str(raw.desc).slice(0, 300)
  const formula = str(raw.formula).slice(0, 300)
  const history = Array.isArray(raw.history)
    ? raw.history.filter(isObject).map((h) => ({
        at: str(h.at),
        text: str(h.text).slice(0, 200)
      })).filter((h) => h.text).slice(-20)
    : []
  if (!desc && !formula && !history.length) return null
  return { desc, formula, history }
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
    params: isObject(raw.params) ? raw.params : {},
    meta: normalizeFieldMeta(raw.meta)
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

function normalizeAppliedColumns(raw) {
  if (!Array.isArray(raw)) return []
  const textKeys = ['op', 'source', 'amount', 'volume', 'unit', 'mode', 'target', 'vwap', 'low', 'open', 'out', 'rsi', 'trend', 'trendMode']
  const numKeys = ['days', 'period', 'band', 'prior', 'pierce', 'above', 'lowBound', 'highBound', 'confirm']
  const boolKeys = ['descending', 'yang']
  return raw.filter(isObject).map((s) => {
    const step = {}
    for (const key of textKeys) {
      const v = str(s[key]).trim().slice(0, 30)
      if (v) step[key] = v
    }
    for (const key of numKeys) {
      const n = Number(s[key])
      if (s[key] !== undefined && s[key] !== '' && Number.isFinite(n)) step[key] = n
    }
    for (const key of boolKeys) {
      if (s[key] !== undefined) step[key] = s[key] !== false
    }
    if (step.op === 'standard') {
      step.standardId = str(s.standardId).trim().slice(0, 60)
      step.outputKey = str(s.outputKey).trim().slice(0, 60)
      step.outType = str(s.outType).trim().slice(0, 20)
      step.outOptions = Array.isArray(s.outOptions) ? s.outOptions.map((o) => str(o)).filter(Boolean).slice(0, 30) : []
      if (isObject(s.mapping)) step.mapping = s.mapping
      if (Array.isArray(s.standards)) step.standards = s.standards.filter(isObject)
    }
    return step
  }).filter((s) => s.op && s.out).slice(0, 40)
}

function normalizeDataset(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  const parsed = Array.isArray(raw.fields)
    ? raw.fields.map((f, i) => normalizeDatasetField(f, i)).filter(Boolean).slice(0, 40)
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
    appliedColumns: normalizeAppliedColumns(raw.appliedColumns),
    deletedColumns: Array.isArray(raw.deletedColumns)
      ? raw.deletedColumns.filter(isObject).map((d) => ({
          label: str(d.label).slice(0, 30),
          meta: normalizeFieldMeta(d.meta),
          step: normalizeAppliedColumns(d.step ? [d.step] : [])[0] || null,
          at: str(d.at)
        })).filter((d) => d.label).slice(-20)
      : [],
    derived,
    fileSource: normalizeFileSource(raw.fileSource),
    rowCount: Math.max(0, Math.round(num(raw.rowCount, rows.length))),
    rows,
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

// 由逐笔收益算汇总指标：期望值 / 盈利因子 / 盈亏比 / 最大回撤（复利口径）
function metricsFromReturns(rawRets) {
  const rets = (Array.isArray(rawRets) ? rawRets : []).map((r) => Number(r)).filter((r) => Number.isFinite(r))
  if (!rets.length) return {}
  const wins = rets.filter((r) => r > 0)
  const losses = rets.filter((r) => r < 0)
  const grossWin = wins.reduce((a, b) => a + b, 0)
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0))
  const avgWin = wins.length ? grossWin / wins.length : 0
  const avgLoss = losses.length ? grossLoss / losses.length : 0
  let equity = 1
  let peak = 1
  let maxDrawdown = 0
  for (const r of rets) {
    equity *= 1 + r
    if (equity > peak) peak = equity
    const dd = 1 - equity / peak
    if (dd > maxDrawdown) maxDrawdown = dd
  }
  return {
    expectancy: rets.reduce((a, b) => a + b, 0) / rets.length,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    payoff: avgLoss > 0 ? avgWin / avgLoss : null,
    cumulativeReturn: equity - 1,
    equityMaxDrawdown: maxDrawdown,
    maxDrawdown
  }
}
function maxTradeDrawdownOf(list) {
  const vals = (Array.isArray(list) ? list : []).map((t) => Number(t && t.maxDrawdown)).filter((n) => Number.isFinite(n))
  return vals.length ? Math.max.apply(null, vals) : null
}
// 老回测的 summary 没有这些指标时，用存下来的逐笔明细现算一份（不改变存储）
function enrichRunSummary(run) {
  const sum = isObject(run && run.summary) ? run.summary : {}
  const list = (Array.isArray(run && run.trades) && run.trades.length) ? run.trades : (Array.isArray(run && run.sample) ? run.sample : [])
  const hasCore = sum.expectancy !== undefined && sum.profitFactor !== undefined && sum.maxDrawdown !== undefined
  const out = hasCore ? Object.assign({}, sum) : Object.assign({}, sum, metricsFromReturns(list.map((t) => t && t.ret)))
  const tradeDd = Array.isArray(run && run.trades) ? maxTradeDrawdownOf(run.trades) : null
  if (tradeDd !== null) out.maxDrawdown = tradeDd
  if ((out.cumulativeReturn === undefined || out.equityMaxDrawdown === undefined) && Array.isArray(run && run.trades) && run.trades.length) {
    const expected = Number(sum.trades)
    if (!Number.isFinite(expected) || run.trades.length >= expected) {
      let equity = 1
      let peak = 1
      let maxDd = 0
      for (const t of run.trades) {
        const r = Number(t && t.ret)
        equity *= 1 + (Number.isFinite(r) ? r : 0)
        if (equity > peak) peak = equity
        const dd = 1 - equity / peak
        if (dd > maxDd) maxDd = dd
      }
      if (out.cumulativeReturn === undefined) out.cumulativeReturn = equity - 1
      if (out.equityMaxDrawdown === undefined) out.equityMaxDrawdown = maxDd
    }
  }
  return out
}
// 列表响应里去掉逐笔明细（详情/看K线再按需取），theory 体积能小一个数量级
function publicTheory(theory) {
  if (!theory) return theory
  return Object.assign({}, theory, {
    backtests: (theory.backtests || []).map((r) => Object.assign({}, r, {
      summary: enrichRunSummary(r),
      trades: [],
      sample: [],
      tradeCount: Array.isArray(r.trades) ? r.trades.length : 0
    }))
  })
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
    ? data.backtests.filter(isObject).slice(0, BACKTEST_KEEP).map((run) => ({
        id: str(run.id),
        at: str(run.at),
        mode: ['card', 'pair'].includes(str(run.mode)) ? str(run.mode) : 'standard',
        pairOpenCardId: str(run.pairOpenCardId),
        pairCloseCardId: str(run.pairCloseCardId),
        holdMax: Math.max(0, Math.round(num(run.holdMax, 0))),
        trades: Array.isArray(run.trades) ? run.trades.filter(isObject).slice(0, 200) : [],
        cardId: str(run.cardId),
        cardName: str(run.cardName),
        standardId: str(run.standardId),
        standardName: str(run.standardName),
        standardVersion: Math.max(1, Math.round(num(run.standardVersion, 1))),
        datasetId: str(run.datasetId),
        datasetName: str(run.datasetName),
        rows: Math.max(0, Math.round(num(run.rows, 0))),
        stockField: str(run.stockField),
        stockValue: str(run.stockValue),
        rangeMode: str(run.rangeMode) || 'all',
        dateFrom: str(run.dateFrom),
        dateTo: str(run.dateTo),
        rowStart: Math.max(1, Math.round(num(run.rowStart, 1))),
        rowEnd: Math.max(1, Math.round(num(run.rowEnd, 1000000))),
        holdDays: Math.max(1, Math.round(num(run.holdDays, 5))),
        entryMode: normalizeEntryMode(run.entryMode),
        batchId: str(run.batchId).slice(0, 80),
        direction: str(run.direction) === 'sell' ? 'sell' : 'buy',
        priceField: str(run.priceField),
        noOvernight: run.noOvernight === true,
        feeSide: Number.isFinite(Number(run.feeSide)) ? Number(run.feeSide) : undefined,
        feeModel: normalizeFeeModel(run.feeModel),
        slip: Number.isFinite(Number(run.slip)) ? Number(run.slip) : undefined,
        ruleSnapshot: isObject(run.ruleSnapshot) ? run.ruleSnapshot : null,
        ruleBaseSnapshot: isObject(run.ruleBaseSnapshot) ? run.ruleBaseSnapshot : null,
        ruleDiff: isObject(run.ruleDiff) ? run.ruleDiff : null,
        conditions: Array.isArray(run.conditions) ? run.conditions.filter(isObject) : [],
        entryConditions: Array.isArray(run.entryConditions) ? run.entryConditions.filter(isObject) : [],
        exitConditions: Array.isArray(run.exitConditions) ? run.exitConditions.filter(isObject) : [],
        mapping: isObject(run.mapping) ? run.mapping : {},
        summary: isObject(run.summary) ? run.summary : {},
        sample: Array.isArray(run.sample) ? run.sample.slice(0, 50) : []
      }))
    : []
  const drafts = Array.isArray(data.drafts)
    ? data.drafts.filter(isObject).slice(0, 50).map((d) => {
        const holdDays = Math.max(0, Math.min(1000000, Math.round(num(d.holdDays, 30))))
        return {
        id: str(d.id).trim() || 'draft-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
        cardId: str(d.cardId),
        datasetId: str(d.datasetId),
        stockField: str(d.stockField),
        stockValue: str(d.stockValue),
        rangeMode: ['all', 'date', 'rows'].includes(str(d.rangeMode)) ? str(d.rangeMode) : 'all',
        dateFrom: str(d.dateFrom),
        dateTo: str(d.dateTo),
        rowStart: Math.max(1, Math.round(num(d.rowStart, 1))),
        rowEnd: Math.max(1, Math.round(num(d.rowEnd, 1000000))),
        priceField: str(d.priceField),
        direction: str(d.direction) === 'sell' ? 'sell' : 'buy',
        holdDays,
        holdDaysList: normalizeHoldDaysList(d.holdDaysList, holdDays),
        entryMode: normalizeEntryMode(d.entryMode),
        pairOpenCardId: str(d.pairOpenCardId),
        pairCloseCardId: str(d.pairCloseCardId),
        feeModel: normalizeFeeModel(d.feeModel),
        slip: Number.isFinite(Number(d.slip)) ? Number(d.slip) : undefined,
        conditions: normalizeConditionList(d.conditions),
        savedAt: str(d.savedAt) || new Date().toISOString()
      }
      })
    : []
  return { version: 6, items, values, inbox, standards, cards, logs, datasets, chat, eval27, backtests, drafts }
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

/* ------------------------------------------------------------------ AI 分析 */

const ROUTE_AI = '/ai'
const AI_TIMEOUT_MS = 12000
const AI_MAX_STOCKS = 50
const AI_MAX_MESSAGES = 30

const AI_PERIODS = {
  minute: { key: 'minute', label: '分时', kind: 'minute' },
  daily: { key: 'daily', label: '日线', kind: 'kline', klt: 101, bars: 120 },
  weekly: { key: 'weekly', label: '周线', kind: 'kline', klt: 102, bars: 60 },
  monthly: { key: 'monthly', label: '月线', kind: 'kline', klt: 103, bars: 36 }
}

// 图表单独取数可以比 AI 分析多拿一些历史（AI 提示词只放最近 12 根，不增加 token）
const AI_CHART_BARS = { daily: 250, weekly: 150, monthly: 80 }

const AI_PROMPT_DEFAULTS = {
  minute: '重点分析今天的盘中分时：现价与均价线（VWAP）的位置关系、分时量能变化、RSI(6/12) 是否超买超卖、上午/尾盘的强弱；给出今天剩余时间的观察点和操作建议。',
  daily: '重点分析日线趋势与量价：MA5/10/20/60 的排列、RSI(6/12/24)、MACD、近 20 日支撑压力、换手与量能；给出未来 1-2 周的走势判断和操作建议。',
  weekly: '重点分析周线中期趋势：周线均线排列、周线 RSI、量能变化、阶段高低点；给出未来 1-3 个月的判断和仓位建议。',
  monthly: '重点分析月线长期趋势与位置：月线均线、历史区间分位、量能；给出长期趋势判断和风险提示。'
}

// AI 分析的输出结构（结论/依据/操作建议/风险和失败），可增删改、可排序，存 ai.json
const AI_OUTPUT_DEFAULTS = [
  { id: 'conclusion', title: '结论', hint: '第一句给结论：偏多 / 偏空 / 震荡，并说明偏短线还是偏中线' },
  { id: 'evidence', title: '依据', hint: '分点给依据（趋势、量能、指标、关键价位），每个判断都要引用上面的具体数字' },
  { id: 'action', title: '操作建议', hint: '已持有、未持有分别怎么办，写清触发条件' },
  { id: 'risk', title: '风险和失败', hint: '说明风险与失效条件' }
]

function normalizeOutputSections(raw) {
  const list = Array.isArray(raw) ? raw.filter(isObject) : []
  const out = []
  for (const item of list) {
    const title = str(item.title).trim().slice(0, 20)
    if (!title) continue
    out.push({
      id: /^[A-Za-z0-9_-]{1,30}$/.test(str(item.id)) ? str(item.id) : 'sec-' + (out.length + 1),
      title,
      hint: str(item.hint).trim().slice(0, 200)
    })
    if (out.length >= 8) break
  }
  return out.length ? out : AI_OUTPUT_DEFAULTS.map((s) => Object.assign({}, s))
}

function aiNowId(prefix = 'm') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function aiPeriodKey(value) {
  const key = str(value).trim()
  return AI_PERIODS[key] ? key : 'daily'
}

function aiNumberOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function normalizeAiSnapshot(raw) {
  if (!isObject(raw)) return null
  try {
    const text = JSON.stringify(raw)
    if (text.length > 6000) {
      return {
        source: str(raw.source).slice(0, 20),
        asOf: str(raw.asOf).slice(0, 40),
        price: aiNumberOrNull(raw.price),
        changePct: aiNumberOrNull(raw.changePct)
      }
    }
    return JSON.parse(text)
  } catch {
    return null
  }
}

function normalizeAiMessage(raw) {
  if (!isObject(raw)) return null
  const role = raw.role === 'user' ? 'user' : raw.role === 'assistant' ? 'assistant' : ''
  if (!role) return null
  const text = str(raw.text).slice(0, 8000).trim()
  if (!text) return null
  return {
    id: /^[A-Za-z0-9_-]{1,40}$/.test(str(raw.id)) ? str(raw.id) : aiNowId(),
    role,
    period: role === 'assistant' && raw.period ? aiPeriodKey(raw.period) : '',
    text,
    at: str(raw.at).slice(0, 40) || new Date().toISOString(),
    failed: raw.failed === true,
    snapshot: role === 'assistant' ? normalizeAiSnapshot(raw.snapshot) : null
  }
}

function normalizeAiStock(raw) {
  if (!isObject(raw)) return null
  const code = str(raw.code).trim().slice(0, 12)
  const name = str(raw.name).trim().slice(0, 32)
  const quoteId = str(raw.quoteId).trim()
  if (!code || !name || !/^\d+\.[A-Za-z0-9]+$/.test(quoteId)) return null
  const messages = Array.isArray(raw.messages)
    ? raw.messages.map(normalizeAiMessage).filter(Boolean).slice(-AI_MAX_MESSAGES)
    : []
  return {
    id: /^[A-Za-z0-9_-]{1,40}$/.test(str(raw.id)) ? str(raw.id) : 'ai' + code,
    code,
    name,
    quoteId,
    market: str(raw.market).trim().slice(0, 20),
    createdAt: str(raw.createdAt).slice(0, 40) || new Date().toISOString(),
    messages
  }
}

function normalizeAiBoardSnapshot(raw) {
  if (!isObject(raw)) return null
  return {
    asOf: str(raw.asOf).slice(0, 40),
    price: aiNumberOrNull(raw.price),
    changePct: aiNumberOrNull(raw.changePct)
  }
}

function normalizeAiBoardCell(raw) {
  if (!isObject(raw)) return null
  const failed = raw.failed === true
  const cell = {
    conclusion: str(raw.conclusion).trim().slice(0, 12),
    action: str(raw.action).trim().slice(0, 12),
    key: str(raw.key).trim().slice(0, 40),
    failed,
    at: str(raw.at).slice(0, 40) || new Date().toISOString(),
    snapshot: normalizeAiBoardSnapshot(raw.snapshot)
  }
  const error = str(raw.error).trim().slice(0, 200)
  if (error) cell.error = error
  const lastError = str(raw.lastError).trim().slice(0, 200)
  if (lastError) cell.lastError = lastError
  if (!cell.conclusion && !cell.action && !cell.key && !cell.failed) return null
  return cell
}

function normalizeAiBoard(raw, stocks) {
  const src = isObject(raw) ? raw : {}
  const ids = new Set((stocks || []).map((stock) => stock.id))
  const sel = isObject(src.selection) ? src.selection : {}
  const stockIds = []
  for (const item of Array.isArray(sel.stockIds) ? sel.stockIds : []) {
    const id = str(item).trim()
    if (!ids.has(id) || stockIds.includes(id)) continue
    stockIds.push(id)
  }
  const periods = []
  for (const item of Array.isArray(sel.periods) ? sel.periods : []) {
    const key = str(item).trim()
    if (!AI_PERIODS[key] || periods.includes(key)) continue
    periods.push(key)
  }
  const cells = {}
  const srcCells = isObject(src.cells) ? src.cells : {}
  for (const composite of Object.keys(srcCells)) {
    const parts = composite.split('|')
    const stockId = parts[0]
    const period = parts[1]
    if (!ids.has(stockId) || !AI_PERIODS[period]) continue
    const cell = normalizeAiBoardCell(srcCells[composite])
    if (cell) cells[composite] = cell
    if (Object.keys(cells).length >= AI_MAX_STOCKS * Object.keys(AI_PERIODS).length) break
  }
  return { selection: { stockIds, periods }, cells }
}

function normalizeAiStore(raw) {
  const src = isObject(raw) ? raw : {}
  const srcPrompts = isObject(src.prompts) ? src.prompts : {}
  const prompts = {}
  for (const key of Object.keys(AI_PERIODS)) {
    const text = str(srcPrompts[key]).trim()
    prompts[key] = (text || AI_PROMPT_DEFAULTS[key]).slice(0, 2000)
  }
  const seen = new Set()
  const stocks = []
  if (Array.isArray(src.stocks)) {
    for (const item of src.stocks) {
      const stock = normalizeAiStock(item)
      if (!stock) continue
      const mark = stock.quoteId || stock.code
      if (seen.has(mark)) continue
      seen.add(mark)
      stocks.push(stock)
      if (stocks.length >= AI_MAX_STOCKS) break
    }
  }
  return {
    stocks,
    prompts,
    outputSections: normalizeOutputSections(src.outputSections),
    board: normalizeAiBoard(src.board, stocks)
  }
}

let aiFetchOverride = null

async function aiFetchJson(url) {
  if (aiFetchOverride) return aiFetchOverride(url)
  const attempt = () => new Promise((resolve, reject) => {
    const lib = url.startsWith('http:') ? http : https
    const req = lib.get(url, {
      headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://quote.eastmoney.com/', accept: 'application/json' },
      timeout: AI_TIMEOUT_MS
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        resolve(aiFetchJson(new URL(res.headers.location, url).toString()))
        return
      }
      if (res.statusCode !== 200) { res.resume(); reject(Object.assign(new Error('HTTP ' + res.statusCode), { code: 'HTTP_' + res.statusCode })); return }
      let data = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => {
        try { resolve(JSON.parse(data)) } catch { reject(new Error('行情接口返回的不是 JSON')) }
      })
    })
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    req.on('error', reject)
  })
  try {
    let lastError = null
    for (let i = 0; i < 3; i += 1) {
      try {
        return await attempt()
      } catch (error) {
        lastError = error
        const code = String(error?.code || error?.cause?.code || '')
        if (!['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EPIPE', 'UND_ERR_SOCKET'].includes(code)) throw error
        await new Promise((resolve) => setTimeout(resolve, 120 * (i + 1)))
      }
    }
    throw lastError
  } catch (error) {
    const code = String(error?.code || error?.cause?.code || '')
    let hint = ''
    if (code === 'ENOTFOUND') hint = 'DNS 解析失败，检查网络/代理'
    else if (code === 'ECONNREFUSED') hint = '连接被拒绝，检查代理/防火墙'
    else if (code === 'ETIMEDOUT') hint = '连接超时，检查网络/代理'
    else if (code === 'ECONNRESET') hint = '连接被重置（已重试 3 次），可能被限流/拦截'
    else if (code === 'UND_ERR_SOCKET') hint = '连接被对端关闭（已重试 3 次），稍后再试或检查代理'
    else if (/^CERT_|SELF_SIGNED/.test(code)) hint = '证书校验失败，可能是公司代理拦截'
    const message = code
      ? '网络不通（' + code + '）' + (hint ? '：' + hint : '')
      : '网络请求失败（' + (error?.message || String(error)) + '）'
    throw new Error(message)
  }
}

async function aiSearchStocks(query) {
  const url = 'https://searchapi.eastmoney.com/api/suggest/get?input=' + encodeURIComponent(query)
    + '&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=12'
  const json = await aiFetchJson(url)
  const list = json && json.QuotationCodeTable && Array.isArray(json.QuotationCodeTable.Data)
    ? json.QuotationCodeTable.Data
    : []
  const seen = new Set()
  const results = []
  for (const item of list) {
    const code = str(item.Code).trim()
    const name = str(item.Name).trim()
    const quoteId = str(item.QuoteID).trim()
    if (!code || !name || !/^\d+\.[A-Za-z0-9]+$/.test(quoteId) || seen.has(quoteId)) continue
    seen.add(quoteId)
    results.push({
      code,
      name,
      quoteId,
      market: str(item.SecurityTypeName).trim().slice(0, 20),
      classify: str(item.Classify).trim().slice(0, 20)
    })
    if (results.length >= 10) break
  }
  return results
}

function aiTencentSymbol(stock) {
  const code = str(stock.code).replace(/\D/g, '')
  if (!code) return ''
  const prefix = /^[569]/.test(code) ? 'sh' : (/^[48]/.test(code) ? 'bj' : 'sz')
  return prefix + code
}

function aiFetchTextNative(url) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('http:') ? http : https
    const req = lib.get(url, {
      headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://gu.qq.com/', accept: 'application/json' },
      timeout: AI_TIMEOUT_MS
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        resolve(aiFetchTextNative(new URL(res.headers.location, url).toString()))
        return
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return }
      let data = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { data += chunk })
      res.on('end', () => resolve(data))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

// 腾讯日/周/月 K 线：东财 push2his 本机常被 ECONNRESET，作为兜底。
// row = [日期, 开, 收, 高, 低, 量(手)]；没有成交额/换手，记为 NaN 显示为 —
async function aiTencentKlineData(stock, period) {
  const symbol = aiTencentSymbol(stock)
  if (!symbol) throw new Error('股票代码不合法')
  const kind = period.key === 'daily' ? 'day' : (period.key === 'weekly' ? 'week' : 'month')
  const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='
    + encodeURIComponent(symbol + ',' + kind + ',,,' + period.bars + ',qfq')
  let json
  try {
    json = JSON.parse(await aiFetchTextNative(url))
  } catch (error) {
    throw new Error('腾讯行情解析失败：' + (error?.message || error))
  }
  const node = json && json.data && json.data[symbol]
  const rows = node && (node['qfq' + kind] || node[kind])
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('行情接口没有返回数据（可能停牌、代码无效或市场未开盘）')
  }
  const bars = []
  for (const row of rows) {
    if (!Array.isArray(row)) continue
    const date = str(row[0]).slice(0, 10)
    const open = Number(row[1])
    const close = Number(row[2])
    const high = Number(row[3])
    const low = Number(row[4])
    const volume = Number(row[5])
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close <= 0) continue
    bars.push({
      date, open, close, high, low, volume,
      amount: NaN, amplitude: NaN, changePct: NaN, change: NaN, turnover: NaN
    })
  }
  if (!bars.length) throw new Error('行情数据解析失败')
  for (let i = 0; i < bars.length; i++) {
    const prev = i > 0 ? bars[i - 1].close : null
    if (prev && prev > 0) {
      bars[i].change = bars[i].close - prev
      bars[i].changePct = (bars[i].close / prev - 1) * 100
      bars[i].amplitude = (bars[i].high - bars[i].low) / prev * 100
    }
  }
  return { name: stock.name, bars }
}

// 腾讯分时：lines = "HHMM 价 累计量(手) 累计额(元)"
async function aiTencentTrendsData(stock) {
  const symbol = aiTencentSymbol(stock)
  if (!symbol) throw new Error('股票代码不合法')
  const url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + encodeURIComponent(symbol)
  let json
  try {
    json = JSON.parse(await aiFetchTextNative(url))
  } catch (error) {
    throw new Error('腾讯分时解析失败：' + (error?.message || error))
  }
  const node = json && json.data && json.data[symbol]
  const raw = node && node.data && Array.isArray(node.data.data) ? node.data.data : []
  if (!raw.length) throw new Error('行情接口没有返回分时数据（可能停牌或市场未开盘）')
  const dateRaw = str(node.data.date)
  const day = /^\d{8}$/.test(dateRaw)
    ? dateRaw.slice(0, 4) + '-' + dateRaw.slice(4, 6) + '-' + dateRaw.slice(6, 8)
    : ''
  const qt = node.qt && Array.isArray(node.qt[symbol]) ? node.qt[symbol] : []
  const preClose = Number(qt[4])
  const points = []
  let prevVolume = 0
  let prevAmount = 0
  for (const line of raw) {
    const parts = String(line).trim().split(/\s+/)
    const hhmm = str(parts[0]).padStart(4, '0')
    if (!/^\d{4}$/.test(hhmm)) continue
    const price = Number(parts[1])
    if (!Number.isFinite(price) || price <= 0) continue
    const cumVolume = Number(parts[2]) || 0
    const cumAmount = Number(parts[3]) || 0
    const volume = Math.max(0, cumVolume - prevVolume)
    const amount = Math.max(0, cumAmount - prevAmount)
    prevVolume = cumVolume
    prevAmount = cumAmount
    points.push({
      time: (day ? day + ' ' : '') + hhmm.slice(0, 2) + ':' + hhmm.slice(2, 4),
      open: price,
      price,
      high: price,
      low: price,
      volume,
      amount,
      avg: cumVolume > 0 ? cumAmount / (cumVolume * 100) : price
    })
  }
  if (!points.length) throw new Error('分时数据解析失败')
  return {
    name: stock.name,
    points,
    preClose: Number.isFinite(preClose) && preClose > 0 ? preClose : points[0].price,
    decimal: 2
  }
}

async function aiKlineData(stock, period) {
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + encodeURIComponent(stock.quoteId)
    + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'
    + '&klt=' + period.klt + '&fqt=1&end=20500101&lmt=' + period.bars
  let emError = null
  try {
    const json = await aiFetchJson(url)
    const data = json && json.data
    if (!data || !Array.isArray(data.klines) || !data.klines.length) {
      throw new Error('返回为空')
    }
    const bars = data.klines.map((line) => {
      const parts = String(line).split(',')
      return {
        date: str(parts[0]).slice(0, 10),
        open: Number(parts[1]),
        close: Number(parts[2]),
        high: Number(parts[3]),
        low: Number(parts[4]),
        volume: Number(parts[5]),
        amount: Number(parts[6]),
        amplitude: Number(parts[7]),
        changePct: Number(parts[8]),
        change: Number(parts[9]),
        turnover: Number(parts[10])
      }
    }).filter((bar) => Number.isFinite(bar.close))
    if (!bars.length) throw new Error('解析失败')
    return { name: str(data.name), bars }
  } catch (error) {
    emError = error
  }
  try {
    return await aiTencentKlineData(stock, period)
  } catch (fallbackError) {
    throw new Error('行情接口失败（东方财富：' + (emError?.message || emError) + '；腾讯：' + (fallbackError?.message || fallbackError) + '）')
  }
}

/* ---------------------------------------------------- 大盘环境（0.51.0）日线 */

function marketFieldMatch(fields, matchers) {
  for (const re of matchers) {
    const hit = fields.find((f) => re.test(String(f.label || '')) || re.test(String(f.key || '')))
    if (hit) return hit
  }
  return null
}

// 把数据集（字段中文名优先、key 兜底）转成大盘环境需要的日线；缺开/高/低用收盘兜底
function marketBarsFromDataset(ds) {
  if (!ds) return []
  const fields = Array.isArray(ds.fields) ? ds.fields : []
  const fDate = marketFieldMatch(fields, [/^日期$/, /^date$/i, /^时间$/, /^trade.?date$/i])
  const fOpen = marketFieldMatch(fields, [/^开盘/, /^open$/i])
  const fHigh = marketFieldMatch(fields, [/^最高/, /^high$/i])
  const fLow = marketFieldMatch(fields, [/^最低/, /^low$/i])
  const fClose = marketFieldMatch(fields, [/^收盘/, /^close$/i, /^价格$/, /^price$/i])
  const fVol = marketFieldMatch(fields, [/^成交量/, /^volume$/i, /^vol$/i, /^总手/])
  const fAmt = marketFieldMatch(fields, [/^成交额/, /^金额$/, /^amount$/i])
  const fChg = marketFieldMatch(fields, [/^涨跌幅/, /^change.?pct$/i, /^涨幅/])
  const numOf = (row, f) => {
    if (!f || !row || !row.values) return NaN
    const n = Number(row.values[f.key])
    return Number.isFinite(n) ? n : NaN
  }
  const byDate = new Map()
  for (const row of ds.rows || []) {
    const dateRaw = String((fDate && row.values && row.values[fDate.key]) || row.date || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) continue
    const close = numOf(row, fClose)
    if (!Number.isFinite(close) || close <= 0) continue
    const open = numOf(row, fOpen)
    const high = numOf(row, fHigh)
    const low = numOf(row, fLow)
    byDate.set(dateRaw, {
      date: dateRaw,
      open: Number.isFinite(open) ? open : close,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      volume: numOf(row, fVol),
      amount: numOf(row, fAmt),
      changePct: numOf(row, fChg)
    })
  }
  return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

function parseEastmoneyKlines(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => {
    const parts = String(line).split(',')
    return {
      date: str(parts[0]).slice(0, 10),
      open: Number(parts[1]),
      close: Number(parts[2]),
      high: Number(parts[3]),
      low: Number(parts[4]),
      volume: Number(parts[5]),
      amount: Number(parts[6]),
      changePct: Number(parts[8])
    }
  }).filter((bar) => /^\d{4}-\d{2}-\d{2}$/.test(bar.date) && Number.isFinite(bar.close) && bar.close > 0)
}

// 大盘基准日线：东财 push2his（显式 secid，不用 quoteIdOf 猜）→ 腾讯 fqkline 兜底
async function marketFetchDailyBars(benchmark) {
  const code = str(benchmark && benchmark.code).replace(/\D/g, '')
  const secid = str(benchmark && benchmark.secid).trim()
  let emError = null
  if (secid) {
    try {
      const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + encodeURIComponent(secid)
        + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61'
        + '&klt=101&fqt=1&end=20500101&lmt=800'
      const json = await aiFetchJson(url)
      const data = json && json.data
      const bars = parseEastmoneyKlines(data && data.klines)
      if (!bars.length) throw new Error('返回为空')
      return { source: '东方财富', sourceKey: 'eastmoney', name: str(data.name) || str(benchmark.name), bars }
    } catch (error) {
      emError = error
    }
  }
  try {
    const symbol = str(benchmark && benchmark.tencent).trim()
      || ((str(benchmark && benchmark.market) === 'SZ' ? 'sz' : 'sh') + code)
    if (!code && !symbol) throw new Error('没有代码')
    const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='
      + encodeURIComponent(symbol + ',day,,,800,qfq')
    let json
    try {
      json = JSON.parse(await aiFetchTextNative(url))
    } catch (error) {
      throw new Error('腾讯行情解析失败：' + (error?.message || error))
    }
    const node = json && json.data && json.data[symbol]
    const rows = (node && (node.qfqday || node.day)) || []
    const bars = []
    for (const row of rows) {
      if (!Array.isArray(row)) continue
      const date = str(row[0]).slice(0, 10)
      const close = Number(row[2])
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || close <= 0) continue
      const open = Number(row[1])
      const high = Number(row[3])
      const low = Number(row[4])
      bars.push({
        date,
        open: Number.isFinite(open) ? open : close,
        high: Number.isFinite(high) ? high : close,
        low: Number.isFinite(low) ? low : close,
        close,
        volume: Number(row[5]),
        amount: NaN,
        changePct: NaN
      })
    }
    if (!bars.length) throw new Error('腾讯接口没有返回数据（可能代码无效或接口受限）')
    bars.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    for (let i = 0; i < bars.length; i++) {
      const prev = i > 0 ? bars[i - 1].close : null
      if (prev && prev > 0) bars[i].changePct = (bars[i].close / prev - 1) * 100
    }
    return { source: '腾讯', sourceKey: 'tencent', name: str(benchmark.name), bars }
  } catch (fallbackError) {
    const emMsg = emError ? (emError.message || String(emError)) : '未配置 secid'
    throw new Error('联网抓取大盘日线失败（东方财富：' + emMsg + '；腾讯：' + (fallbackError?.message || fallbackError) + '）')
  }
}

async function aiTrendsData(stock) {
  const url = 'https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=' + encodeURIComponent(stock.quoteId)
    + '&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13'
    + '&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0'
  let emError = null
  try {
    const json = await aiFetchJson(url)
    const data = json && json.data
    if (!data || !Array.isArray(data.trends) || !data.trends.length) {
      throw new Error('返回为空')
    }
    const points = data.trends.map((line) => {
      const parts = String(line).split(',')
      return {
        time: str(parts[0]).slice(0, 16),
        open: Number(parts[1]),
        price: Number(parts[2]),
        high: Number(parts[3]),
        low: Number(parts[4]),
        volume: Number(parts[5]),
        amount: Number(parts[6]),
        avg: Number(parts[7])
      }
    }).filter((point) => Number.isFinite(point.price))
    if (!points.length) throw new Error('分时数据解析失败')
    return {
      name: str(data.name),
      points,
      preClose: Number(data.preClose),
      decimal: Number(data.decimal)
    }
  } catch (error) {
    emError = error
  }
  try {
    return await aiTencentTrendsData(stock)
  } catch (fallbackError) {
    throw new Error('分时行情失败（东方财富：' + (emError?.message || emError) + '；腾讯：' + (fallbackError?.message || fallbackError) + '）')
  }
}

async function aiChartData(stock, periodKey) {
  const period = AI_PERIODS[periodKey]
  if (period.kind === 'minute') {
    const data = await aiTrendsData(stock)
    const points = data.points.map((point) => ({
      t: point.time,
      p: point.price,
      avg: point.avg,
      v: point.volume
    }))
    return {
      period: periodKey,
      label: period.label,
      name: data.name || stock.name,
      code: stock.code,
      asOf: points.length ? points[points.length - 1].t : '',
      preClose: Number.isFinite(data.preClose) ? data.preClose : null,
      points
    }
  }
  const limit = AI_CHART_BARS[periodKey] || period.bars
  const data = await aiKlineData(stock, Object.assign({}, period, { bars: limit }))
  const bars = data.bars.map((bar) => ({
    t: bar.date,
    o: bar.open,
    h: bar.high,
    l: bar.low,
    c: bar.close,
    v: bar.volume
  }))
  return {
    period: periodKey,
    label: period.label,
    name: data.name || stock.name,
    code: stock.code,
    asOf: bars.length ? bars[bars.length - 1].t : '',
    bars
  }
}

function tdxRsiSeries(closes, period, dayKeys) {
  const n = closes.length
  const out = new Array(n).fill(null)
  if (!(period > 0) || n < 2) return out
  let hasIntraday = false
  if (dayKeys) {
    const count = new Map()
    for (let i = 0; i < n; i++) {
      const d = String(dayKeys[i] || '')
      const total = (count.get(d) || 0) + 1
      count.set(d, total)
      if (total > 1) hasIntraday = true
    }
  }
  if (!hasIntraday) {
    // 日线：连续序列，首根差值起算（通达信初始化）
    let g = null
    let l = null
    for (let i = 1; i < n; i++) {
      const prev = closes[i - 1]
      const cur = closes[i]
      if (!Number.isFinite(prev) || !Number.isFinite(cur)) {
        out[i] = g === null ? null : (g + l === 0 ? 50 : 100 * g / (g + l))
        continue
      }
      const diff = cur - prev
      const gain = diff > 0 ? diff : 0
      const loss = diff < 0 ? -diff : 0
      if (g === null) { g = gain; l = loss }
      else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
      out[i] = g + l === 0 ? 50 : 100 * g / (g + l)
    }
    return out
  }
  // 分时：每日重置、初始状态为 0；当天前 2 根（09:30、09:31）不出值，09:32 起出值
  let g = 0
  let l = 0
  let day = ''
  let count = 0
  for (let i = 0; i < n; i++) {
    const d = dayKeys ? String(dayKeys[i] || '') : ''
    if (d !== day) {
      day = d
      g = 0
      l = 0
      count = 0
    }
    if (count === 0) {
      // 当天第一根：只作为次根的差分基准
      count = 1
      continue
    }
    const prev = closes[i - 1]
    const cur = closes[i]
    if (Number.isFinite(prev) && Number.isFinite(cur)) {
      const diff = cur - prev
      const gain = diff > 0 ? diff : 0
      const loss = diff < 0 ? -diff : 0
      g = (gain + (period - 1) * g) / period
      l = (loss + (period - 1) * l) / period
    }
    if (count >= 2) out[i] = g + l === 0 ? 50 : 100 * g / (g + l)
    count++
  }
  return out
}

function emaSeries(values, period) {
  const list = (values || []).map(Number)
  if (!list.length) return []
  const k = 2 / (period + 1)
  const out = []
  let prev = list[0]
  for (let i = 0; i < list.length; i++) {
    prev = i === 0 ? list[0] : list[i] * k + prev * (1 - k)
    out.push(prev)
  }
  return out
}

function aiSma(values, period) {
  const list = (values || []).map(Number).filter((v) => Number.isFinite(v))
  if (period <= 0 || list.length < period) return null
  const slice = list.slice(-period)
  return slice.reduce((sum, value) => sum + value, 0) / slice.length
}

function aiRsi(values, period) {
  const list = (values || []).map(Number).filter((v) => Number.isFinite(v))
  if (period <= 0 || list.length < period + 1) return null
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const diff = list[i] - list[i - 1]
    if (diff >= 0) gain += diff
    else loss -= diff
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  for (let i = period + 1; i < list.length; i++) {
    const diff = list[i] - list[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100
  return 100 - 100 / (1 + avgGain / avgLoss)
}

function aiEmaSeries(values, period) {
  const list = (values || []).map(Number)
  if (!list.length) return []
  const k = 2 / (period + 1)
  const out = []
  let prev = list[0]
  for (let i = 0; i < list.length; i++) {
    prev = i === 0 ? list[0] : list[i] * k + prev * (1 - k)
    out.push(prev)
  }
  return out
}

function aiMacd(closes) {
  if (!Array.isArray(closes) || closes.length < 35) return null
  const fast = aiEmaSeries(closes, 12)
  const slow = aiEmaSeries(closes, 26)
  const dif = fast.map((value, i) => value - slow[i])
  const dea = aiEmaSeries(dif, 9)
  const last = dif.length - 1
  return { dif: dif[last], dea: dea[last], hist: (dif[last] - dea[last]) * 2 }
}

function aiFmt(value, digits = 2) {
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(digits) : '—'
}

function aiPct(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return (n > 0 ? '+' : '') + n.toFixed(2) + '%'
}

function aiMoney(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return '—'
  if (n >= 100000000) return (n / 100000000).toFixed(2) + ' 亿'
  if (n >= 10000) return (n / 10000).toFixed(1) + ' 万'
  return n.toFixed(0)
}

function aiKlineAnalysis(period, data) {
  const bars = data.bars || []
  const last = bars[bars.length - 1]
  const prev = bars.length > 1 ? bars[bars.length - 2] : null
  const closes = bars.map((bar) => bar.close)
  const volumes = bars.map((bar) => bar.volume)
  const range = (n) => {
    const slice = bars.slice(-n)
    const highs = slice.map((bar) => bar.high).filter((value) => Number.isFinite(value))
    const lows = slice.map((bar) => bar.low).filter((value) => Number.isFinite(value))
    return {
      high: highs.length ? Math.max(...highs) : null,
      low: lows.length ? Math.min(...lows) : null
    }
  }
  const range20 = range(20)
  const range60 = range(60)
  const macd = aiMacd(closes)
  const volMa5 = aiSma(volumes.slice(0, -1), 5)
  const volRatio = volMa5 && volMa5 > 0 ? last.volume / volMa5 : null
  const snapshot = {
    source: 'eastmoney',
    period: period.key,
    periodLabel: period.label,
    fetchedAt: new Date().toISOString(),
    asOf: last.date,
    price: last.close,
    changePct: last.changePct,
    open: last.open,
    high: last.high,
    low: last.low,
    prevClose: prev ? prev.close : null,
    volume: last.volume,
    amount: last.amount,
    turnover: last.turnover,
    points: bars.length,
    indicators: {
      ma5: aiSma(closes, 5),
      ma10: aiSma(closes, 10),
      ma20: aiSma(closes, 20),
      ma60: aiSma(closes, 60),
      rsi6: aiRsi(closes, 6),
      rsi12: aiRsi(closes, 12),
      rsi24: aiRsi(closes, 24),
      macdDif: macd ? macd.dif : null,
      macdDea: macd ? macd.dea : null,
      macdHist: macd ? macd.hist : null,
      volMa5,
      volRatio
    },
    range: { high20: range20.high, low20: range20.low, high60: range60.high, low60: range60.low }
  }
  const rows = bars.slice(-12)
  const block = [
    '【最新】收盘 ' + aiFmt(last.close) + '，涨跌幅 ' + aiPct(last.changePct) + '，开盘 ' + aiFmt(last.open)
      + '，最高 ' + aiFmt(last.high) + '，最低 ' + aiFmt(last.low) + '，成交量 ' + aiFmt(last.volume, 0)
      + ' 手，成交额 ' + aiMoney(last.amount) + '，换手率 ' + aiFmt(last.turnover) + '%',
    '【均线】MA5 ' + aiFmt(snapshot.indicators.ma5) + ' / MA10 ' + aiFmt(snapshot.indicators.ma10)
      + ' / MA20 ' + aiFmt(snapshot.indicators.ma20) + ' / MA60 ' + aiFmt(snapshot.indicators.ma60),
    '【指标】RSI6 ' + aiFmt(snapshot.indicators.rsi6, 1) + ' / RSI12 ' + aiFmt(snapshot.indicators.rsi12, 1)
      + ' / RSI24 ' + aiFmt(snapshot.indicators.rsi24, 1)
      + '；MACD DIF ' + aiFmt(snapshot.indicators.macdDif) + ' / DEA ' + aiFmt(snapshot.indicators.macdDea)
      + ' / 柱 ' + aiFmt(snapshot.indicators.macdHist)
      + '；量比（对 5 均量）' + aiFmt(volRatio, 2),
    '【区间】近 20 根 高 ' + aiFmt(range20.high) + ' / 低 ' + aiFmt(range20.low)
      + '；近 60 根 高 ' + aiFmt(range60.high) + ' / 低 ' + aiFmt(range60.low),
    '【最近 12 根 K 线】日期,开盘,最高,最低,收盘,成交量(手),涨跌幅%',
    ...rows.map((bar) => [bar.date, aiFmt(bar.open), aiFmt(bar.high), aiFmt(bar.low), aiFmt(bar.close), aiFmt(bar.volume, 0), aiPct(bar.changePct)].join(','))
  ].join('\n')
  return { snapshot, block }
}

function aiMinuteAnalysis(data) {
  const points = data.points || []
  const last = points[points.length - 1]
  const first = points[0]
  const prices = points.map((point) => point.price)
  const highs = points.map((point) => point.high).filter((value) => Number.isFinite(value))
  const lows = points.map((point) => point.low).filter((value) => Number.isFinite(value))
  const high = highs.length ? Math.max(...highs) : null
  const low = lows.length ? Math.min(...lows) : null
  const volume = points.reduce((sum, point) => sum + (Number(point.volume) || 0), 0)
  const amount = points.reduce((sum, point) => sum + (Number(point.amount) || 0), 0)
  const last5Volume = points.slice(-5).reduce((sum, point) => sum + (Number(point.volume) || 0), 0)
  const preClose = Number.isFinite(data.preClose) && data.preClose > 0 ? data.preClose : first.open
  const changePct = preClose ? (last.price / preClose - 1) * 100 : null
  const avgDev = last.avg ? (last.price / last.avg - 1) * 100 : null
  const rsi6 = aiRsi(prices, 6)
  const rsi12 = aiRsi(prices, 12)
  const snapshot = {
    source: 'eastmoney',
    period: 'minute',
    periodLabel: '分时',
    fetchedAt: new Date().toISOString(),
    asOf: String(last.time).slice(0, 16),
    price: last.price,
    changePct,
    open: first.price,
    high,
    low,
    prevClose: preClose,
    volume,
    amount,
    avgPrice: last.avg,
    points: points.length,
    indicators: { rsi6, rsi12, avgDev }
  }
  const tail = points.slice(-15)
  const block = [
    '【分时概况】' + first.time + ' ~ ' + last.time + '，共 ' + points.length + ' 个分钟点',
    '【最新】现价 ' + aiFmt(last.price) + '，涨跌幅 ' + aiPct(changePct) + '，均价线 ' + aiFmt(last.avg)
      + '，今开 ' + aiFmt(first.price) + '，最高 ' + aiFmt(high) + '，最低 ' + aiFmt(low) + '，昨收 ' + aiFmt(preClose),
    '【量能】累计成交量 ' + aiFmt(volume, 0) + ' 手，成交额 ' + aiMoney(amount) + '；最后 5 分钟成交量 ' + aiFmt(last5Volume, 0) + ' 手',
    '【指标】分时 RSI6 ' + aiFmt(rsi6, 1) + ' / RSI12 ' + aiFmt(rsi12, 1) + '；现价相对均价线 ' + aiPct(avgDev),
    '【最后 15 分钟】时间,现价,均价,成交量(手)',
    ...tail.map((point) => [point.time, aiFmt(point.price), aiFmt(point.avg), aiFmt(point.volume, 0)].join(','))
  ].join('\n')
  return { snapshot, block }
}

function aiTemplateText(template, stock, period) {
  return str(template)
    .replace(/\{股票\}/g, stock.name)
    .replace(/\{代码\}/g, stock.code)
    .replace(/\{周期\}/g, period.label)
}

function buildAiPrompt(stock, period, analysis, template, extra, sections) {
  const list = normalizeOutputSections(sections)
  const steps = list.map((sec, i) => (i + 1) + '. ' + sec.title + '：' + (sec.hint || sec.title) + '；').concat([
    (list.length + 1) + '. 中文，300~600 字，分点简短，不要写免责声明。'
  ])
  return [
    '你是 A 股技术分析助手，服务对象是个人投资者。只根据下面给出的行情数据分析，不要编造新闻、公告、资金流向、业绩或基本面数据。',
    '',
    '【股票】' + stock.name + '（' + stock.code + (stock.market ? ' · ' + stock.market : '') + '）',
    '【周期】' + period.label + '（数据截至 ' + analysis.snapshot.asOf + '，来源：东方财富公开行情）',
    '',
    analysis.block,
    '',
    '【用户的分析要求】',
    aiTemplateText(template, stock, period),
    extra ? '\n【本次补充要求】\n' + extra : '',
    '',
    '【输出要求】',
    '严格按下面的顺序写，每项单独一段，格式是「标题：内容」：',
    steps.join('\n')
  ].join('\n')
}

// 对比矩阵：只要关键字，不要完整分析（省 token），输出 JSON 再解析
function buildAiBoardPrompt(stock, period, analysis, template) {
  const focus = str(template).trim()
  return [
    '你是 A 股技术分析助手。只根据下面给出的行情数据，给一个最简短的结论，不要分析过程。',
    '',
    '【股票】' + stock.name + '（' + stock.code + (stock.market ? ' · ' + stock.market : '') + '）',
    '【周期】' + period.label + '（数据截至 ' + analysis.snapshot.asOf + '，来源：东方财富公开行情）',
    '',
    analysis.block,
    '',
    focus ? '【用户关注点】' + aiTemplateText(focus, stock, period).slice(0, 400) : '【用户关注点】无，按周期常规重点判断',
    '',
    '【输出格式】只输出一个 JSON 对象，不要代码块、不要解释：',
    '{"conclusion":"偏多|偏空|震荡","action":"持有|加仓|减仓|观望|止损","key":"1-2 个关键数字，如 支撑1487/压力1535 或 RSI6 28"}',
    'conclusion 只能是 偏多 / 偏空 / 震荡；action 只能是 持有 / 加仓 / 减仓 / 观望 / 止损；key 不超过 24 个字。'
  ].join('\n')
}

function parseAiBoardCell(raw) {
  const source = String(raw || '').trim()
  const cleaned = source.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  let obj = null
  try {
    obj = JSON.parse(cleaned)
  } catch {
    const hit = /\{[\s\S]*\}/.exec(cleaned)
    if (hit) {
      try { obj = JSON.parse(hit[0]) } catch { /* ignore */ }
    }
  }
  const pick = (keys) => {
    if (!isObject(obj)) return ''
    for (const key of keys) {
      if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim()
    }
    return ''
  }
  let conclusion = pick(['conclusion', '结论', '判定', '方向'])
  let action = pick(['action', '操作', '操作建议', '建议'])
  let key = pick(['key', '关键', '关键数字', '关键位'])
  if (!conclusion && !action && !key) {
    const grab = (re) => {
      const hit = re.exec(cleaned)
      return hit ? hit[1].trim() : ''
    }
    conclusion = grab(/结论[:：]\s*([^\n;；,，]{1,16})/)
    action = grab(/操作(?:建议)?[:：]\s*([^\n;；,，]{1,16})/)
    key = grab(/关键(?:数字|位)?[:：]\s*([^\n]{1,40})/)
    if (!conclusion && !action && !key) key = cleaned.replace(/\s+/g, ' ').slice(0, 40)
  }
  return {
    conclusion: conclusion.slice(0, 12),
    action: action.slice(0, 12),
    key: key.slice(0, 40)
  }
}

function buildAiFollowPrompt(stock, snapshot, transcript, text) {
  return [
    '你是 A 股技术分析助手。下面是「' + stock.name + '（' + stock.code + '）」最近的行情快照和分析对话。回答追问时沿用这些数据，不要编造新数据；数据不够就直接说明需要重新拉取。',
    '',
    '【最近行情快照】',
    JSON.stringify(snapshot),
    '',
    '【对话记录】',
    transcript,
    '',
    '【用户追问】',
    text,
    '',
    '要求：中文，分点，先给结论，200 字以内优先，引用具体数字。'
  ].join('\n')
}

function pushAiMessage(stock, message) {
  stock.messages = (stock.messages || []).concat([message]).slice(-AI_MAX_MESSAGES)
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

  let lastPositionsSync = ''
  function syncPositionsDatasetIfChanged() {
    let count = 0
    let tail = ''
    for (const stock of state.stocks || []) {
      for (const record of stock.records || []) {
        count++
        tail = record.id + ':' + (record.updatedAt || '')
      }
    }
    const extraFields = state.positionsFields || []
    const extraKey = extraFields.map((f) => f.label).join(',')
    const extraSig = (state.stocks || []).map((s2) => extraFields.map((f) => String((s2.fields && s2.fields[f.key]) || '')).join('~')).join('|')
    const fingerprint = count + '|' + (state.stocks || []).length + '|' + tail + '|' + extraKey + '|' + extraSig
    if (fingerprint === lastPositionsSync) return
    lastPositionsSync = fingerprint
    syncPositionsDataset()
  }

  function syncPositionsDataset() {
    const stocks = state.stocks || []
    const archivedMap = new Map(stocks.map((s) => [s.name, s.archived === true]))
    const ledger = []
    for (const stock of stocks) {
      for (const record of stock.records || []) ledger.push(Object.assign({}, record, { stock: stock.name }))
    }
    ledger.sort((a, b) => String((a.date || '') + (a.time || '')).localeCompare(String((b.date || '') + (b.time || ''))))
    const running = new Map()
    const rows = ledger.map((r) => {
      const stock = String(r.stock || '')
      const cur = running.get(stock) || { qty: 0, invest: 0 }
      const price = Number(r.price) || 0
      const qty = Number(r.qty) || 0
      const fee = Number(r.fee) || 0
      if (r.side === '买入') { cur.qty += qty; cur.invest += price * qty + fee }
      else if (r.side === '卖出') { cur.qty -= qty; cur.invest -= price * qty - fee }
      else { cur.invest += Number(r.amount) || 0 }
      running.set(stock, cur)
      const cost = cur.qty > 0 ? cur.invest / cur.qty : 0
      return {
        id: newRowId(),
        date: String(r.date || ''),
        values: {
          f_date: String(r.date || ''),
          f_stock: stock,
          f_side: String(r.side || ''),
          f_price: price,
          f_qty: qty,
          f_fee: fee,
          f_qty_total: cur.qty,
          f_invest: Math.round(cur.invest * 100) / 100,
          f_cost: Math.round(cost * 1000) / 1000,
          f_note: String(r.note || ''),
          f_archived: archivedMap.get(stock) ? '是' : '否'
        },
        tags: []
      }
    })
    const extraFields = (state.positionsFields || []).map((f) => ({
      key: f.key, label: f.label, type: 'text', unit: str(f.unit), options: []
    }))
    // 有计算规则（expr）的字段：后台按每只股票重放出来的变量算，算出来的值同时写回这只股票的 fields
    const calcFields = (state.positionsFields || []).filter((f) => str(f.expr))
    const calcByStock = new Map()
    for (const stock of state.stocks || []) {
      const computed = {}
      if (calcFields.length) {
        const vars = stockCalcVars(stock)
        for (const f of calcFields) {
          const out = evalStockExpr(f.expr, vars)
          if (out === null) continue
          // 单位是 % 时按百分比显示（11.28%），其它单位只显示数字（单位在表头）
          const shown = str(f.unit) === '%' ? out.toFixed(2) + '%' : out.toFixed(2)
          computed[f.key] = shown
          stock.fields = stock.fields || {}
          stock.fields[f.key] = shown
        }
      }
      calcByStock.set(stock.name, computed)
    }
    for (let i = 0; i < rows.length; i++) {
      const stockName = String(rows[i].values.f_stock || '')
      const stock = (state.stocks || []).find((s2) => s2.name === stockName)
      const computed = calcByStock.get(stockName) || {}
      for (const f of extraFields) {
        rows[i].values[f.key] = computed[f.key] !== undefined
          ? computed[f.key]
          : String((stock && stock.fields && stock.fields[f.key]) || '')
      }
    }
    const dataset = {
      id: 'ds-positions',
      kind: 'table',
      name: '持仓',
      note: '由持仓页自动生成（含历史），请勿手改；最后一列是归档标识',
      fields: [
        { key: 'f_date', label: '日期', type: 'text', unit: '', options: [] },
        { key: 'f_stock', label: '股票', type: 'text', unit: '', options: [] },
        { key: 'f_side', label: '方向', type: 'text', unit: '', options: [] },
        { key: 'f_price', label: '价格', type: 'number', unit: '', options: [] },
        { key: 'f_qty', label: '数量', type: 'number', unit: '', options: [] },
        { key: 'f_fee', label: '费用', type: 'number', unit: '', options: [] },
        { key: 'f_qty_total', label: '累计数量', type: 'number', unit: '', options: [] },
        { key: 'f_invest', label: '累计投入', type: 'number', unit: '', options: [] },
        { key: 'f_cost', label: '累计成本', type: 'number', unit: '', options: [] },
        { key: 'f_note', label: '备注', type: 'text', unit: '', options: [] },
        { key: 'f_archived', label: '归档', type: 'text', unit: '', options: [] }
      ].concat(extraFields),
      derived: [],
      rows
    }
    try {
      dbSaveDataset(dataset)
      return true
    } catch {
      return false
    }
  }

  // 东财实时价（60 秒缓存）：有 code 就用 code，没有 code 就只能手工价
  const QUOTE_CACHE = new Map()
  function quoteIdOf(stock) {
    const code = str(stock && stock.code).replace(/\D/g, '')
    if (!code) return ''
    if (/^[659]/.test(code)) return '1.' + code
    return '0.' + code
  }
  function pickBestStockHit(results, name) {
    const list = (results || []).filter((r) => /^[01]\.[A-Za-z0-9]+$/.test(r.quoteId) && /^\d+$/.test(r.code))
    if (!list.length) return null
    const exact = list.find((r) => r.name === name)
    if (exact) return exact
    const prefixed = list.find((r) => r.name.indexOf(name) === 0)
    return prefixed || list[0]
  }

  async function fetchQuotePrice(stock) {
    const quoteId = quoteIdOf(stock)
    if (!quoteId) return null
    const cached = QUOTE_CACHE.get(quoteId)
    if (cached && Date.now() - cached.at < 60000) return cached.price
    try {
      const url = 'https://push2.eastmoney.com/api/qt/stock/get?secid=' + encodeURIComponent(quoteId)
        + '&fltt=2&invt=2&fields=f43,f57,f58'
      const json = await aiFetchJson(url)
      const data = json && json.data
      const price = data ? Number(data.f43) : NaN
      if (!Number.isFinite(price) || price <= 0) return null
      QUOTE_CACHE.set(quoteId, { price, at: Date.now() })
      return price
    } catch {
      return null
    }
  }
  // 更新所有持仓的现价（联网）
  async function refreshPricesNow(options) {
    const resolveCodes = !options || options.resolve !== false
    const result = { updated: 0, failed: [], resolved: 0 }
    for (const stock of state.stocks || []) {
      if (stock.archived === true) continue
      if (!quoteIdOf(stock) && resolveCodes) {
        // 没有代码的先按名字查一次（优先 A 股/基金，避开美股同名）
        try {
          const best = pickBestStockHit(await aiSearchStocks(stock.name), stock.name)
          if (best && best.code) { stock.code = best.code; result.resolved += 1 }
        } catch { /* ignore */ }
      }
      if (!quoteIdOf(stock)) { result.failed.push(stock.name + '（没有代码）'); continue }
      const price = await fetchQuotePrice(stock)
      if (price === null) { result.failed.push(stock.name + '（取不到）'); continue }
      stock.price = price
      result.updated += 1
    }
    return result
  }

  // 用模型给「持仓表自定义字段」写一句释义 + 计算口径
  async function aiPositionsFieldRule(positionsState, payload) {
    const key = str(payload?.key).trim()
    const field = (positionsState.positionsFields || []).find((f) => f.key === key)
    if (!field) throw bad('找不到这个字段')
    const cols = (positionsState.columns || []).map((c) => c.label).filter(Boolean)
    const prompt = [
      '你在帮一个「持仓成本台」插件给每只股票的扩展字段写定义。',
      '字段名：' + field.label,
      '持仓页已有的列：' + cols.join('、'),
      '已知可用的持仓数据：日期、股票、方向、价格、数量、费用、累计数量、累计投入、累计成本、备注、归档、现价、市值、盈亏。',
      '可用变量（表达式里只能出现这些）：现价、数量、累计数量、累计投入、累计成本、市值、盈亏、收益率。',
      '请写三样东西：',
      '1) desc：一句话释义；',
      '2) formula：给人看的计算口径，纯文本；',
      '3) expr：能被机器算的表达式，只能用 + - * / 和括号、数字、上面那些变量名，例如 (现价*累计数量-累计投入)/累计投入*100。算不了就留空。',
      '只输出 JSON：{"desc":"...","formula":"...","expr":"..."}，不要解释。'
    ].join('\n')
    const result = await askHarnessText(ctx, prompt)
    if (!result.ok) throw bad(result.error || '模型不可用')
    const match = String(result.text || '').match(/\{[\s\S]*\}/)
    if (!match) throw bad('模型没有返回可用结果')
    let parsed = {}
    try { parsed = JSON.parse(match[0]) } catch { parsed = {} }
    return {
      desc: str(parsed.desc).slice(0, 300),
      formula: str(parsed.formula).slice(0, 300),
      expr: str(parsed.expr).slice(0, 200)
    }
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
        setTimeout(() => { try { syncPositionsDatasetIfChanged() } catch { /* ignore */ } }, 0)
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
            calc: normalized.calc,
            dividend: normalized.dividend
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
          dividend: converted.dividend || state.dividend,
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
          '每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，成交时间，没有就空字符串）、side（买入/卖出/分红/红利税；图片里的「股息红利差异扣税」「红利税」「红利补税」一律填「红利税」）、price（数字）、qty（数字）、amount（数字：分红/红利税时只取图片里的「金额」列，买入卖出可省略）、name（股票名称，没有就空字符串）。',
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
            '每项格式：{"date":"YYYY-MM-DD","time":"HH:MM:SS","side":"买入/卖出/分红/红利税","price":数字,"qty":数字,"amount":数字,"name":"股票名"}；「股息红利差异扣税」「红利税」「红利补税」的 side 填「红利税」，amount 取「金额」列',
            'time 是成交时间，图片里有就填（如 09:35:12），没有就给空字符串；分红/红利税行的 amount 取图片里的「金额」列（如果没有金额列，才用 价格×数量）；没有日期就用 ' + new Date().toISOString().slice(0, 10) + '；判断不了的行跳过；一条都没有就输出 []。',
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
        const payload = isObject(body.payload) ? body.payload : {}
        if (type === 'refreshPositionsMirror') {
          // 有计算字段时先联网更新现价（取不到的保持手工价），再重建镜像表
          let prices = null
          if ((state.positionsFields || []).some((f) => str(f.expr))) {
            try { prices = await refreshPricesNow({ resolve: false }) } catch { prices = null }
          }
          const ok = syncPositionsDataset()
          persist(state)
          send(res, 200, { ok: true, state, refreshed: ok, prices })
          return
        }
        if (type === 'refreshPrices') {
          const prices = await refreshPricesNow()
          syncPositionsDataset()
          persist(state)
          send(res, 200, { ok: true, state, prices })
          return
        }
        if (type === 'searchStocks') {
          const results = await aiSearchStocks(str(payload?.q).trim())
          send(res, 200, { ok: true, results })
          return
        }
        if (type === 'aiPositionsFieldRule') {
          const rule = await aiPositionsFieldRule(state, payload)
          persist(state)
          send(res, 200, { ok: true, state, fieldRule: rule })
          return
        }
        const action = actions[type]
        if (!action) {
          send(res, 400, { ok: false, error: '未知操作：' + type })
          return
        }
        state = action(state, payload)
        // 新股票第一次出现时，去东财按名字查一次代码（取不到就算了，不影响记账）
        if (type === 'addTrade') {
          const target = (state.stocks || []).find((x) => x.name === str(payload?.name).trim())
          if (target) {
            const given = str(payload?.code).replace(/\D/g, '').slice(0, 8)
            if (given) target.code = given
            else if (!target.code) {
              // 没选代码时按名字查一次（取不到就算了，不影响记账）
              try {
                const hit = pickBestStockHit(await aiSearchStocks(target.name), target.name)
                if (hit && hit.code) target.code = hit.code
              } catch { /* ignore */ }
            }
          }
        }
        persist(state)
        setTimeout(() => { try { syncPositionsDatasetIfChanged() } catch { /* ignore */ } }, 0)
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
  // 本机模板：放在用户数据目录，不随插件（npm/github）发布；处理规则 ③ 内置模板 里展示
  const localTemplatesFile = join(dataDir, 'local-templates.json')
  function loadLocalTemplates() {
    try {
      const raw = JSON.parse(readFileSync(localTemplatesFile, 'utf8'))
      if (!Array.isArray(raw)) return []
      return raw.filter(isObject).map((t, i) => ({
        id: str(t.id) || 'local-' + i,
        name: str(t.name).trim().slice(0, 60),
        description: str(t.description).slice(0, 500),
        desc: str(t.desc).slice(0, 1000),
        formula: str(t.formula).slice(0, 1000),
        tag: str(t.tag).slice(0, 60),
        version: Math.max(1, Math.round(num(t.version, 1))),
        effectiveFrom: str(t.effectiveFrom).slice(0, 20),
        source: isObject(t.source)
          ? { mode: str(t.source.mode) || 'manual', note: str(t.source.note).slice(0, 300), updatedAt: str(t.source.updatedAt) }
          : { mode: 'manual', note: '', updatedAt: '' },
        content: str(t.content).slice(0, 2000),
        note: str(t.note).slice(0, 500),
        steps: Array.isArray(t.steps) ? t.steps.filter(isObject) : []
      })).filter((t) => t.name && t.steps.length).slice(0, 50)
    } catch { return [] }
  }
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
  if (!datasetCols.includes('applied_columns')) db.exec('ALTER TABLE datasets ADD COLUMN applied_columns TEXT')
  if (!datasetCols.includes('deleted_columns')) db.exec('ALTER TABLE datasets ADD COLUMN deleted_columns TEXT')
  const safeJson = (text, fallback) => {
    try { return JSON.parse(text) } catch { return fallback }
  }
  const dbUpsertDataset = db.prepare(`
    INSERT INTO datasets (id, kind, standard_id, name, note, fields, derived, file_source, input_map, rules, applied_columns, deleted_columns, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind, standard_id = excluded.standard_id, name = excluded.name, note = excluded.note,
      fields = excluded.fields, derived = excluded.derived, file_source = excluded.file_source,
      input_map = excluded.input_map, rules = excluded.rules, applied_columns = excluded.applied_columns,
      deleted_columns = excluded.deleted_columns, updated_at = excluded.updated_at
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
      JSON.stringify(dataset.appliedColumns || []),
      JSON.stringify(dataset.deletedColumns || []),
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
        appliedColumns: d.applied_columns ? safeJson(d.applied_columns, []) : [],
        deletedColumns: d.deleted_columns ? safeJson(d.deleted_columns, []) : [],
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

  /* ---------------------------------------------------- 大盘环境引擎（0.51.0） */
  const marketFile = join(dataDir, 'market.json')
  function loadMarketConfigFromDisk() {
    const warnings = []
    let raw = null
    try { raw = JSON.parse(readFileSync(marketFile, 'utf8')) } catch { raw = null }
    return { config: normalizeMarketConfig(raw, warnings), warnings }
  }
  let marketLoaded = loadMarketConfigFromDisk()
  let marketConfig = marketLoaded.config
  let marketWarnings = marketLoaded.warnings.slice()
  function persistMarketConfig(config, warnings = marketWarnings) {
    const next = normalizeMarketConfig(config, warnings)
    next.updatedAt = new Date().toISOString()
    const tmp = marketFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, marketFile)
    marketConfig = next
    marketWarnings = warnings
    return next
  }

  function dbLoadDatasetById(id) {
    const dsId = str(id).trim()
    if (!dsId) return null
    let d
    try { d = dbRead.prepare('SELECT * FROM datasets WHERE id = ?').get(dsId) } catch { return null }
    if (!d) return null
    const rows = dbRead.prepare('SELECT id, date, values_json, tags, updated_at FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(dsId).map((r) => ({
      id: r.id,
      date: r.date,
      values: safeJson(r.values_json, {}),
      tags: safeJson(r.tags, []),
      updatedAt: r.updated_at
    }))
    return normalizeDataset({
      id: d.id,
      kind: d.kind,
      standardId: d.standard_id,
      name: d.name,
      note: d.note,
      fields: safeJson(d.fields, []),
      derived: safeJson(d.derived, []),
      fileSource: d.file_source ? safeJson(d.file_source, null) : null,
      inputMap: d.input_map ? safeJson(d.input_map, {}) : {},
      rules: d.rules ? safeJson(d.rules, []) : [],
      appliedColumns: d.applied_columns ? safeJson(d.applied_columns, []) : [],
      deletedColumns: d.deleted_columns ? safeJson(d.deleted_columns, []) : [],
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      rowCount: rows.length,
      rows
    })
  }
  function marketBenchmarkBars(benchmark) {
    const dsId = str(benchmark && benchmark.datasetId) || ('ds-market-' + str(benchmark && benchmark.code).replace(/\D/g, ''))
    const ds = dbLoadDatasetById(dsId)
    return { ds, bars: marketBarsFromDataset(ds) }
  }
  function marketBenchmarkStatus(config) {
    return (config.benchmarks || []).map((b) => {
      const { ds, bars } = marketBenchmarkBars(b)
      return Object.assign({}, b, {
        status: {
          rows: bars.length,
          latestDate: bars.length ? bars[bars.length - 1].date : '',
          datasetName: ds ? ds.name : '',
          datasetExists: Boolean(ds),
          hasData: bars.length > 0
        }
      })
    })
  }
  function marketEnvBundle(config) {
    const list = marketBenchmarkStatus(config)
    const mainB = list.find((b) => b.enabled && b.role === 'main') || null
    const auxB = list.find((b) => b.enabled && b.role === 'aux') || null
    const mainBars = mainB ? marketBenchmarkBars(mainB).bars : []
    const auxBars = auxB ? marketBenchmarkBars(auxB).bars : []
    let current = null
    let history = []
    if (mainBars.length) {
      current = evaluateMarketEnv({ main: mainBars, aux: auxBars }, mainBars[mainBars.length - 1].date, config)
      history = buildEnvHistory({ main: mainBars, aux: auxBars }, config, { limit: 500 })
    }
    const cards = (theory.cards || []).map((card) => {
      const effective = resolveFilter(card.marketFilter, config.globalFilter)
      return {
        id: card.id,
        name: card.name,
        marketFilter: card.marketFilter || { mode: 'inherit', levels: [3, 2] },
        effective,
        allowedToday: effective.active ? marketAllowsEntry(current, effective) : true
      }
    })
    const datasets = dbLoadDatasets({ withRows: false }).map((d) => ({
      id: d.id, name: d.name, rowCount: d.rowCount || 0, updatedAt: d.updatedAt
    }))
    return {
      config,
      configHash: configHash(config),
      warnings: marketWarnings.slice(),
      benchmarks: list,
      current,
      history,
      cards,
      datasets,
      hasMain: Boolean(mainB),
      mainBenchmarkId: mainB ? mainB.id : '',
      version: MARKET_VERSION
    }
  }

  const MARKET_FIELD_DEFS = [
    { label: '日期', type: 'text', key: 'f_date' },
    { label: '开盘', type: 'number', key: 'f_open' },
    { label: '最高', type: 'number', key: 'f_high' },
    { label: '最低', type: 'number', key: 'f_low' },
    { label: '收盘', type: 'number', key: 'f_close' },
    { label: '成交量', type: 'number', key: 'f_volume' },
    { label: '成交额', type: 'number', key: 'f_amount' },
    { label: '涨跌幅', type: 'number', unit: '%', key: 'f_changePct' }
  ]

  // 把抓到的日线幂等写入数据集：同日期覆盖，保留数据集原有列/行；新数据集命名 大盘·<名>·日线
  function upsertMarketDataset(benchmark, fetched, sourceLabel) {
    const datasetId = str(benchmark.datasetId).trim() || ('ds-market-' + str(benchmark.code).replace(/\D/g, ''))
    let ds = dbLoadDatasetById(datasetId)
    if (!ds) {
      ds = normalizeDataset({
        id: datasetId,
        kind: 'table',
        name: '大盘·' + str(benchmark.name || benchmark.code) + '·日线',
        note: '大盘环境引擎自动抓取的日线（' + sourceLabel + '）',
        fields: [],
        derived: [],
        rows: []
      })
    }
    ds.fields = Array.isArray(ds.fields) ? ds.fields : []
    const fieldOf = (def) => {
      let f = ds.fields.find((x) => x.label === def.label) || ds.fields.find((x) => x.key === def.key)
      if (!f) {
        let key = def.key
        let n = 1
        while (ds.fields.some((x) => x.key === key)) { n += 1; key = def.key + '_' + n }
        f = { key, label: def.label, type: def.type || 'number', unit: def.unit || '', options: [] }
        ds.fields.push(f)
      } else if (def.type === 'number' && f.type === 'text') {
        f.type = 'number'
      }
      return f
    }
    const fieldsByLabel = {}
    for (const def of MARKET_FIELD_DEFS) fieldsByLabel[def.label] = fieldOf(def)
    const rowsByDate = new Map()
    for (const row of ds.rows || []) {
      const d = str(row.date).slice(0, 10)
        || str(row.values && row.values[fieldsByLabel['日期'].key]).slice(0, 10)
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) rowsByDate.set(d, row)
    }
    let added = 0
    let updated = 0
    for (const bar of fetched.bars) {
      const prev = rowsByDate.get(bar.date)
      const values = prev ? Object.assign({}, prev.values) : {}
      const putNum = (label, value) => {
        const f = fieldsByLabel[label]
        if (f && value !== undefined && value !== null && Number.isFinite(Number(value))) values[f.key] = Number(value)
      }
      values[fieldsByLabel['日期'].key] = bar.date
      putNum('开盘', bar.open)
      putNum('最高', bar.high)
      putNum('最低', bar.low)
      putNum('收盘', bar.close)
      putNum('成交量', bar.volume)
      putNum('成交额', bar.amount)
      putNum('涨跌幅', bar.changePct)
      const row = prev || { id: newRowId(), date: bar.date, values: {}, tags: [] }
      row.date = bar.date
      row.values = values
      row.tags = Array.isArray(row.tags) ? row.tags : []
      if (prev) updated += 1
      else { added += 1; rowsByDate.set(bar.date, row) }
    }
    ds.rows = Array.from(rowsByDate.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    dbSaveDataset(ds)
    return {
      datasetId: ds.id,
      datasetName: ds.name,
      added,
      updated,
      rows: ds.rows.length,
      latestDate: ds.rows.length ? ds.rows[ds.rows.length - 1].date : '',
      source: sourceLabel
    }
  }

  const marketActions = {
    saveMarketConfig(payload) {
      const raw = isObject(payload && payload.config) ? payload.config : (payload || {})
      const warnings = []
      const next = normalizeMarketConfig(raw, warnings)
      const saved = persistMarketConfig(next, warnings)
      return { config: saved, warnings, market: marketEnvBundle(marketConfig) }
    },
    resetMarketConfig() {
      const saved = persistMarketConfig(defaultMarketConfig(), [])
      return { config: saved, warnings: [], market: marketEnvBundle(marketConfig) }
    },
    async updateMarketBars(payload) {
      const id = str(payload && payload.benchmarkId).trim()
      const benchmark = (marketConfig.benchmarks || []).find((b) => b.id === id)
      if (!benchmark) throw bad('找不到这个基准')
      const fetched = await marketFetchDailyBars(benchmark)
      const info = upsertMarketDataset(benchmark, fetched, fetched.source)
      if (!benchmark.datasetId) persistMarketConfig(marketConfig)
      return {
        update: Object.assign({ benchmarkId: benchmark.id, name: benchmark.name }, info),
        market: marketEnvBundle(marketConfig)
      }
    },
    setBenchmarkDataset(payload) {
      const id = str(payload && payload.benchmarkId).trim()
      const datasetId = str(payload && payload.datasetId).trim()
      const benchmark = (marketConfig.benchmarks || []).find((b) => b.id === id)
      if (!benchmark) throw bad('找不到这个基准')
      if (datasetId && !dbLoadDatasetById(datasetId)) throw bad('找不到这个数据集')
      benchmark.datasetId = datasetId
      const saved = persistMarketConfig(marketConfig)
      return { config: saved, market: marketEnvBundle(saved) }
    }
  }

  const RULE_OPS = ['vwap', 'rsi', 'lowest', 'volratio', 'volavg', 'timefix', 'minuteindex', 'ma', 'dayopen', 'openchg', 'pullback', 'belowvwap', 'rsirecover', 'standard']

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
        const closeKey = findFieldByLabel(dataset, step.close || '收盘')
        for (const row of rows) {
          const day = dateOf(row)
          if (day !== currentDay) { currentDay = day; sumAmount = 0; sumVolume = 0 }
          const amount = numOf(row, step.amount)
          const volume = numOf(row, step.volume)
          if (amount !== null) sumAmount += amount
          if (volume !== null) sumVolume += volume * unit
          let value = sumVolume > 0 ? sumAmount / sumVolume : null
          if (value !== null && closeKey) {
            const close = numOf(row, step.close || '收盘')
            if (close && value > 0) {
              // 金额单位可能是元/千元/万元，用收盘价校准
              if (value < close * 0.05) value *= 10000
              else if (value > close * 20) value /= 10000
            }
          }
          row.values[outField] = value === null ? undefined : Math.round(value * 1000) / 1000
        }
        added.push(str(step.out) || '均价线')
      } else if (op === 'rsi') {
        const outField = ensureCalcField(dataset, str(step.out) || 'RSI', '')
        const period = Math.max(2, Math.min(100, Math.round(num(step.period, 14))))
        const closes = rows.map((row) => numOf(row, step.source))
        const dayKeys = rows.map((row) => dateOf(row))
        const series = tdxRsiSeries(closes, period, dayKeys)
        for (let i = 0; i < rows.length; i++) {
          rows[i].values[outField] = series[i] === null ? undefined : Math.round(series[i] * 100) / 100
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
          const intradayIndex = new Array(rows.length)
          let dayCount = 0
          let currentDay = null
          for (let i = 0; i < rows.length; i++) {
            const day = dateOf(rows[i])
            if (day !== currentDay) { currentDay = day; dayCount = 0 }
            intradayIndex[i] = dayCount++
          }
          const minuteOf = (row, i) => {
            const raw = timeField ? String(row.values[timeField.key] || '') : ''
            const hit = raw.match(/(\d{1,2}:\d{2})/)
            return hit ? hit[1].padStart(5, '0') : 'bar' + intradayIndex[i]
          }
          const byMinute = new Map()
          for (let i = 0; i < rows.length; i++) {
            if (vols[i] === null) continue
            const key = minuteOf(rows[i], i)
            if (!byMinute.has(key)) byMinute.set(key, [])
            byMinute.get(key).push({ day: dateOf(rows[i]), vol: vols[i], index: i })
          }
          for (let i = 0; i < rows.length; i++) {
            const key = minuteOf(rows[i], i)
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
      } else if (op === 'timefix') {
        const srcField = findFieldByLabel(dataset, step.source || '时间')
        if (!srcField) throw bad('找不到时间列')
        const srcKey = srcField.key
        const period = [1, 5, 15, 30, 60].includes(Number(step.period)) ? Number(step.period) : 1
        const hk = str(step.mode) === 'hk'
        const morningEnd = hk ? 12 * 60 : 11 * 60 + 30
        const afternoonStart = hk ? 13 * 60 : 13 * 60
        const afternoonEnd = hk ? 16 * 60 : 15 * 60
        const dayCount = new Map()
        const fmt = (mins) => String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0')
        for (const row of rows) {
          const day = dateOf(row)
          if (!day) continue
          const k = dayCount.get(day) || 0
          dayCount.set(day, k + 1)
          let mins = 9 * 60 + 30 + k * period
          if (mins >= morningEnd) mins += afternoonStart - morningEnd
          if (mins > afternoonEnd) continue
          row.values[srcKey] = day + ' ' + fmt(mins)
        }
        added.push('时间')
      } else if (op === 'minuteindex') {
        const outField = ensureCalcField(dataset, str(step.out) || '分钟号', '')
        const dayCount = new Map()
        for (const row of rows) {
          const day = dateOf(row)
          const k = (dayCount.get(day) || 0) + 1
          dayCount.set(day, k)
          row.values[outField] = k
        }
        added.push(str(step.out) || '分钟号')
      } else if (op === 'ma') {
        const period = Math.max(2, Math.min(240, Math.round(num(step.period, 5))))
        const outField = ensureCalcField(dataset, str(step.out) || ('MA' + period), '')
        const sourceKey = findFieldByLabel(dataset, step.source || '收盘')
        if (!sourceKey) throw bad('找不到列：' + (step.source || '收盘'))
        const vals = rows.map((row) => numOf(row, step.source || '收盘'))
        for (let i = 0; i < rows.length; i++) {
          let out
          if (i >= period - 1) {
            const slice = vals.slice(i - period + 1, i + 1)
            if (slice.every((v) => v !== null)) out = Math.round((slice.reduce((a, b) => a + b, 0) / period) * 1000) / 1000
          }
          rows[i].values[outField] = out
        }
        added.push(str(step.out) || ('MA' + period))
      } else if (op === 'dayopen') {
        const outField = ensureCalcField(dataset, str(step.out) || '当日开盘价', '')
        const openKey = findFieldByLabel(dataset, step.source || '开盘')
        if (!openKey) throw bad('找不到开盘列')
        let currentDay = null
        let dayOpen = null
        for (const row of rows) {
          const day = dateOf(row)
          const o = numOf(row, step.source || '开盘')
          if (day !== currentDay) { currentDay = day; dayOpen = null }
          if (dayOpen === null && o !== null) dayOpen = o
          row.values[outField] = dayOpen === null ? undefined : Math.round(dayOpen * 1000) / 1000
        }
        added.push(str(step.out) || '当日开盘价')
      } else if (op === 'openchg') {
        const outField = ensureCalcField(dataset, str(step.out) || '每日开涨幅', '')
        const openKey = findFieldByLabel(dataset, step.source || '开盘')
        const closeKey = findFieldByLabel(dataset, step.target || '收盘')
        if (!openKey || !closeKey) throw bad('找不到开盘/收盘列')
        let currentDay = null
        let dayOpen = null
        for (const row of rows) {
          const day = dateOf(row)
          const o = numOf(row, step.source || '开盘')
          const c = numOf(row, step.target || '收盘')
          if (day !== currentDay) { currentDay = day; dayOpen = null }
          if (dayOpen === null && o !== null) dayOpen = o
          row.values[outField] = dayOpen !== null && dayOpen !== 0 && c !== null
            ? Math.round(((c - dayOpen) / dayOpen) * 10000) / 100
            : undefined
        }
        added.push(str(step.out) || '每日开涨幅')
      } else if (op === 'pullback') {
        if (!str(step.out)) throw bad('加工列缺少输出列名')
        const outField = ensureCalcField(dataset, str(step.out), '')
        const vwapField = findFieldByLabel(dataset, step.vwap || '均价线')
        const lowField = findFieldByLabel(dataset, step.low || '最低')
        const closeField = findFieldByLabel(dataset, step.source || '收盘')
        const openField = findFieldByLabel(dataset, step.open || '开盘')
        if (!vwapField || !lowField || !closeField || !openField) throw bad('pullback 需要 均价线/最低/收盘/开盘 四列')
        const vwapKey = vwapField.key
        const lowKey = lowField.key
        const closeKey = closeField.key
        const openKey = openField.key
        // 规则（用户口径）：前面 N 根都在均价线上方且收盘价越来越低，
        // 本根回踩均价线（离均价线 ≤ band）、收阳、收盘价大于均价线
        const band = Math.max(0, Math.min(0.05, num(step.band, 0.002)))
        const above = Math.max(1, Math.min(20, Math.round(num(step.above, num(step.prior, 3)))))
        const needDescending = step.descending !== false
        const needYang = step.yang !== false
        const pierce = Math.max(0, Math.min(0.1, num(step.pierce, 0)))
        const vwapOf = (row) => Number(row.values[vwapKey])
        const closeOf = (row) => Number(row.values[closeKey])
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i]
          const low = Number(row.values[lowKey])
          const close = closeOf(row)
          const open = Number(row.values[openKey])
          const vwap = vwapOf(row)
          let ok = Number.isFinite(low) && Number.isFinite(close) && Number.isFinite(open) && Number.isFinite(vwap) && vwap > 0
            && close > vwap
            && (needYang ? close > open : true)
            && low >= vwap * (1 - band)
            && low <= vwap * (1 + band)
          if (ok) {
            let prevClose = null
            for (let k = 1; k <= above; k += 1) {
              const prev = rows[i - k]
              if (!prev) { ok = false; break }
              const pc = closeOf(prev)
              const pv = vwapOf(prev)
              if (!Number.isFinite(pc) || !Number.isFinite(pv) || pc <= pv) { ok = false; break }
              if (needDescending) {
                if (prevClose === null) prevClose = pc
                else if (!(pc > prevClose)) { ok = false; break }
                prevClose = pc
              }
            }
          }
          // 第二种信号：破线收回（最低价跌破均价线、收盘又站回均价线上方、收阳）
          // 单独成一支，不再要求「前 N 根在均价线上方且走低」——否则几乎不触发（实测 292 根里只有 4 根同时满足）
          if (!ok && pierce > 0) {
            ok = Number.isFinite(low) && Number.isFinite(close) && Number.isFinite(open) && Number.isFinite(vwap) && vwap > 0
              && close > vwap
              && (needYang ? close > open : true)
              && low < vwap
              && low >= vwap * (1 - pierce)
          }
          row.values[outField] = ok ? 1 : 0
        }
        added.push(str(step.out))
      } else if (op === 'belowvwap') {
        if (!str(step.out)) throw bad('加工列缺少输出列名')
        const outField = ensureCalcField(dataset, str(step.out), '')
        const vwapField = findFieldByLabel(dataset, step.vwap || '均价线')
        const closeField = findFieldByLabel(dataset, step.source || '收盘')
        if (!vwapField || !closeField) throw bad('belowvwap 需要 均价线/收盘 两列')
        const factor = num(step.factor, 0.997) || 0.997
        let streak = 0
        let currentDay = null
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i]
          const day = String(row.date || '')
          if (day !== currentDay) { currentDay = day; streak = 0 }
          const close = Number(row.values[closeField.key])
          const vwap = Number(row.values[vwapField.key])
          if (Number.isFinite(close) && Number.isFinite(vwap) && vwap > 0 && close < vwap * factor) streak += 1
          else streak = 0
          row.values[outField] = streak
        }
        added.push(str(step.out))
      } else if (op === 'rsirecover') {
        if (!str(step.out)) throw bad('加工列缺少输出列名')
        const outField = ensureCalcField(dataset, str(step.out), '')
        const rsiField = findFieldByLabel(dataset, step.rsi || 'RSI6')
        const trendField = findFieldByLabel(dataset, step.trend || '均价线')
        if (!rsiField || !trendField) throw bad('rsirecover 需要 RSI 列和均线列（默认 RSI6 / 均价线）')
        const lows = num(step.lowBound, 25)
        const highs = num(step.highBound, 30)
        const confirm = Math.max(1, Math.min(10, Math.round(num(step.confirm, 2))))
        const trendMode = str(step.trendMode) === 'net' ? 'net' : 'each'
        if (!(lows < highs)) throw bad('跌破阈值必须小于回升阈值')
        const rsiKey = rsiField.key
        const trendKey = trendField.key
        const rsiOf = (row) => Number(row.values[rsiKey])
        const trendOf = (row) => Number(row.values[trendKey])
        for (let i = 0; i < rows.length; i += 1) {
          const row = rows[i]
          let ok = i >= confirm
          if (ok) {
            const day = dateOf(row)
            for (let k = i - confirm; k <= i; k += 1) {
              if (dateOf(rows[k]) !== day) { ok = false; break }
            }
          }
          if (ok) {
            const lowIdx = i - confirm
            const lowRsi = rsiOf(rows[lowIdx])
            ok = Number.isFinite(lowRsi) && lowRsi < lows
            for (let k = lowIdx + 1; ok && k <= i; k += 1) {
              const rv = rsiOf(rows[k])
              if (!Number.isFinite(rv) || !(rv > highs)) ok = false
            }
          }
          if (ok) {
            const lowIdx = i - confirm
            if (trendMode === 'net') {
              const t0 = trendOf(rows[lowIdx])
              const t1 = trendOf(rows[i])
              ok = Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0
            } else {
              for (let k = lowIdx + 1; ok && k <= i; k += 1) {
                const t0 = trendOf(rows[k - 1])
                const t1 = trendOf(rows[k])
                if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) ok = false
              }
            }
          }
          row.values[outField] = ok ? 1 : 0
        }
        added.push(str(step.out))
      } else if (op === 'volavg') {
        const outField = ensureCalcField(dataset, str(step.out) || '量均', '')
        const sourceKey = findFieldByLabel(dataset, step.source)
        if (!sourceKey) throw bad('找不到列：' + step.source)
        const period = Math.max(2, Math.min(240, Math.round(num(step.period, 20))))
        const vols = rows.map((row) => numOf(row, step.source))
        for (let i = 0; i < rows.length; i++) {
          let out
          if (i >= period) {
            const prev = vols.slice(i - period, i).filter((v) => v !== null)
            if (prev.length === period) out = Math.round((prev.reduce((a, b) => a + b, 0) / prev.length) * 100) / 100
          }
          rows[i].values[outField] = out
        }
        added.push(str(step.out) || '量均')
      } else if (op === 'standard') {
        const outLabel = str(step.out)
        if (!outLabel) throw bad('字段标准缺少输出列名')
        let outField = (dataset.fields || []).find((f) => f.label === outLabel)
        if (!outField) {
          const key = 'calc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5)
          outField = { key, label: outLabel.slice(0, 40), type: str(step.outType) || 'text', unit: '', options: Array.isArray(step.outOptions) ? step.outOptions : [] }
          dataset.fields = (dataset.fields || []).concat([outField])
        }
        const stds = Array.isArray(step.standards) ? step.standards : []
        const mapping = isObject(step.mapping) ? step.mapping : {}
        for (const row of rows) {
          const values = {}
          for (const k of Object.keys(mapping)) values[k] = row.values[mapping[k]]
          const result = computeStandardValue(stds, str(step.standardId), values)
          row.values[outField.key] = result[step.outputKey] === undefined ? undefined : result[step.outputKey]
        }
        added.push(outLabel)
      }
    }
    return added
  }

  // 已知加工列 → 加工参数（老表没有 appliedColumns 时按列名反推，重建后自动重算）
  const CALC_STEP_BY_LABEL = {
    量均20: { op: 'volavg', source: '总手', period: 20, out: '量均20' },
    量比: { op: 'volratio', source: '总手', mode: 'sameMinute', days: 5, out: '量比' },
    RSI6: { op: 'rsi', source: '收盘', period: 6, out: 'RSI6' },
    均价线: { op: 'vwap', amount: '金额', volume: '总手', unit: '手', out: '均价线' },
    前低: { op: 'lowest', source: '最低', mode: 'today', out: '前低' },
    MA5: { op: 'ma', source: '收盘', period: 5, out: 'MA5' },
    MA10: { op: 'ma', source: '收盘', period: 10, out: 'MA10' },
    MA20: { op: 'ma', source: '收盘', period: 20, out: 'MA20' },
    MA60: { op: 'ma', source: '收盘', period: 60, out: 'MA60' },
    当日开盘价: { op: 'dayopen', source: '开盘', out: '当日开盘价' },
    日内开涨幅: { op: 'openchg', source: '开盘', target: '收盘', out: '日内开涨幅' },
    每日开涨幅: { op: 'openchg', source: '开盘', target: '收盘', out: '每日开涨幅' },
    分钟号: { op: 'minuteindex', out: '分钟号' },
  }
  // 把表里已有、但没记加工参数的加工列补进 appliedColumns（返回补了几条）
  function inferAppliedSteps(dataset) {
    const list = dataset.appliedColumns || []
    let added = 0
    for (const label of Object.keys(CALC_STEP_BY_LABEL)) {
      const field = (dataset.fields || []).find((f) => f.label === label)
      if (!field) continue
      if (list.some((st) => str(st.out) === label)) continue
      list.push(Object.assign({}, CALC_STEP_BY_LABEL[label]))
      added += 1
    }
    dataset.appliedColumns = list
    return added
  }

  // 文件源表里属于「文件本身」的列数（加工列是后来追加的，不算）
  function fileColsOf(dataset) {
    const header = dataset && dataset.fileSource && Array.isArray(dataset.fileSource.header) ? dataset.fileSource.header : []
    if (header.length) return header.length
    return (dataset && dataset.fields ? dataset.fields.length : 0)
  }

  // 按文件内容重建行：只映射文件列，加工列留空，后面按 appliedColumns 重算
  function rebuildRowsFromTable(dataset, table) {
    const fileCols = Math.min(fileColsOf(dataset), table.header.length)
    const fields = dataset.fields || []
    dataset.fields = fields.map((f, i) => (i < fileCols && table.header[i] ? Object.assign({}, f, { label: table.header[i] }) : f))
    dataset.rows = table.rows.map((cells) => {
      const values = {}
      for (let i = 0; i < fileCols; i++) {
        const field = dataset.fields[i]
        const v = cells[i]
        if (!field || v === undefined || v === '') continue
        values[field.key] = field.type === 'number' ? (numericCell(v) === null ? v : numericCell(v)) : v
      }
      return { id: newRowId(), date: dateFromTableCells(table.header, cells), values, tags: [] }
    })
    dataset.fileSource = Object.assign({}, dataset.fileSource, {
      header: table.header,
      syncedAt: new Date().toISOString()
    })
    return dataset
  }

  // 加工项的「一句话释义 + 公式」，给字段 ⓘ 弹窗用
  function describeStep(step) {
    const s = step || {}
    const op = str(s.op)
    const src = str(s.source) || '收盘'
    if (op === 'vwap') {
      return {
        desc: '当日累计成交额 ÷ 累计成交量（按' + (str(s.unit) === '股' ? '股' : '手×100') + '），每天开盘重置',
        formula: '均价线 = Σ金额 / Σ(总手×' + (str(s.unit) === '股' ? '1' : '100') + ')，并用收盘价校准金额单位'
      }
    }
    if (op === 'rsi') {
      const p = num(s.period, 6)
      return { desc: '按' + src + '算 Wilder RSI，周期 ' + p, formula: 'RSI = 100 - 100/(1+平均涨幅/平均跌幅)，周期 ' + p }
    }
    if (op === 'lowest') {
      return { desc: '当天此前的最低价（当天第一根用昨天的低点）', formula: '前低 = min(' + src + ')，逐日重置' }
    }
    if (op === 'volratio') {
      const same = str(s.mode) === 'sameMinute'
      return {
        desc: same ? '当前分钟量 ÷ 过去 ' + num(s.days, 5) + ' 个交易日同一分钟均量（分时量比口径）' : '当前量 ÷ 过去 ' + num(s.period, 20) + ' 根均量',
        formula: same ? '量比 = 当前' + src + ' / 同一分钟前 ' + num(s.days, 5) + ' 日均量' : '量比 = 当前' + src + ' / 前 ' + num(s.period, 20) + ' 根均量'
      }
    }
    if (op === 'volavg') {
      return { desc: '过去 ' + num(s.period, 20) + ' 根' + src + '的均量', formula: '量均 = 前 ' + num(s.period, 20) + ' 根' + src + '的算术平均' }
    }
    if (op === 'ma') {
      const p = num(s.period, 5)
      return { desc: '收盘价 ' + p + ' 期简单均线', formula: 'MA' + p + ' = 前 ' + p + ' 根收盘的算术平均' }
    }
    if (op === 'dayopen') {
      return { desc: '当天第一根的开盘价（同一天每根都相同；日K表就是当天开盘）', formula: '当日开盘价 = 每个交易日第一根的「' + (str(s.source) || '开盘') + '」' }
    }
    if (op === 'openchg') {
      return { desc: '（收盘 − 当日开盘价）/ 当日开盘价 × 100，日内涨跌幅（每天第一根开盘为基准）', formula: '(' + (str(s.target) || '收盘') + ' − 当日开盘价) / 当日开盘价 × 100' }
    }
    if (op === 'pullback') {
      const band = num(s.band, 0.002)
      const prior = num(s.prior, 3)
      return {
        desc: '最低不破' + (str(s.vwap) || '均价线') + '、贴近 ' + (band * 100).toFixed(2) + '% 且收阳，前 ' + prior + ' 根都在黄线上方',
        formula: '最低 ≥ 均价线 且 最低 ≤ 均价线×(1+' + band + ') 且 收盘>开盘，且前 ' + prior + ' 根收盘>均价线 → 1，否则 0'
      }
    }
    if (op === 'rsirecover') {
      const lows = num(s.lowBound, 25)
      const highs = num(s.highBound, 30)
      const confirm = Math.max(1, Math.min(10, Math.round(num(s.confirm, 2))))
      const rsiLabel = str(s.rsi) || 'RSI6'
      const trendLabel = str(s.trend) || '均价线'
      const net = str(s.trendMode) === 'net'
      return {
        desc: rsiLabel + ' 先跌破 ' + lows + '，随后连续 ' + confirm + ' 根都大于 ' + highs + '，且这 ' + (confirm + 1) + ' 根的 ' + trendLabel + (net ? '末根高于首根' : '一根比一根高'),
        formula: rsiLabel + '[0] < ' + lows + ' 且之后 ' + confirm + ' 根都 > ' + highs + '，且 ' + trendLabel + (net ? '[末] > [首]' : ' 逐根抬高') + ' → 1，否则 0'
      }
    }
    if (op === 'minuteindex') {
      return { desc: '当天第几根 K 线（从 1 开始，跨日重置）', formula: '分钟号 = 当天累计根数' }
    }
    if (op === 'timefix') {
      return { desc: '按固定' + num(s.period, 1) + '分钟周期给每根 K 线补出 HH:MM', formula: '第 k 根 = 09:30 + k×' + num(s.period, 1) + ' 分钟（跳过午休）' }
    }
    if (op === 'standard') {
      const std2 = (s.standards || []).find((x) => x.id === s.standardId) || {}
      return { desc: '由字段标准「' + (str(std2.name) || '字段标准') + '」按行计算', formula: '字段标准「' + (str(std2.name) || '字段标准') + '」的输出' }
    }
    return { desc: '', formula: '' }
  }

  // 记录加工项：按 out 列名去重、保持顺序（同步文件后据此重算）
  function recordAppliedSteps(dataset, steps) {
    const list = dataset.appliedColumns || []
    for (const raw of steps || []) {
      const step = Object.assign({}, raw)
      if (step.op === 'timefix' && !step.out) step.out = '时间'
      if (!str(step.op) || !str(step.out)) continue
      const at = list.findIndex((s) => str(s.out) === str(step.out))
      if (at >= 0) list[at] = step
      else list.push(step)
    }
    dataset.appliedColumns = list.slice(0, 40)
    return dataset.appliedColumns
  }

  // 给加工列写 meta（释义/公式）；用户改过的释义不覆盖
  function tagAppliedMeta(dataset) {
    for (const step of dataset.appliedColumns || []) {
      const field = (dataset.fields || []).find((f) => f.label === str(step.out))
      if (!field) continue
      const info = describeStep(step)
      const meta = field.meta || {}
      field.meta = {
        desc: str(meta.desc) || info.desc,
        formula: info.formula || str(meta.formula),
        history: Array.isArray(meta.history) ? meta.history : []
      }
    }
  }

  // 同步文件后自动重算所有加工列
  function recomputeAppliedColumns(dataset) {
    inferAppliedSteps(dataset)
    const done = []
    const errors = []
    for (const step of dataset.appliedColumns || []) {
      try {
        const added = applyRuleToDataset(dataset, { logic: JSON.stringify({ steps: [step] }) })
        for (const label of added) done.push(label)
      } catch (error) {
        errors.push(str(step.out || step.op) + '：' + (error && error.message ? error.message : error))
      }
    }
    if (done.length) tagAppliedMeta(dataset)
    return { done, errors }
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
    const conditions = Array.isArray(payload?.conditions) && payload.conditions.length
      ? payload.conditions.filter(isObject)
      : (card.conditions || []).filter(isObject)
    const labelToKey = new Map((ds.fields || []).map((f) => [f.label, f.key]))
    const resolved = conditions.map((c) => {
      const field = str(c.field)
      const refField = str(c.refField)
      return Object.assign({}, c, {
        field: labelToKey.get(field) || field,
        refField: refField ? (labelToKey.get(refField) || refField) : ''
      })
    })
    if (!resolved.length) throw bad('策略卡还没有结构化条件：先在卡片里加条件，或用 AI 解析')
    for (const c of resolved) {
      if (!fieldKeys.has(str(c.field))) throw bad('条件列不存在：' + c.field)
      if (!['>', '<', '>=', '<=', '==', '!='].includes(str(c.op))) throw bad('不支持的运算符：' + c.op)
      if (str(c.refField)) {
        if (!fieldKeys.has(str(c.refField))) throw bad('比较列「' + c.refField + '」在表里找不到，请改成表里的列名（如 量均20），或换一张表')
      } else if (c.value === undefined || c.value === null || String(c.value).trim() === '') {
        throw bad('条件缺比较值')
      }
    }
    const holdDays = Math.max(0, Math.min(250, Math.round(num(payload?.holdDays, 5))))
    const direction = str(payload?.direction) === 'sell' ? 'sell' : 'buy'
    const stockField = str(payload?.stockField).trim()
    const stockValue = str(payload?.stockValue).trim()
    const rangeMode = ['all', 'date', 'rows'].includes(str(payload?.rangeMode)) ? str(payload?.rangeMode) : 'all'
    const dateFrom = str(payload?.dateFrom).trim()
    const dateTo = str(payload?.dateTo).trim()
    const rowStart = Math.max(1, Math.round(num(payload?.rowStart, 1)))
    const rowEnd = Math.max(rowStart, Math.round(num(payload?.rowEnd, 1000000)))
    if (stockField && !fieldKeys.has(stockField)) throw bad('股票列不存在')
    if (rangeMode === 'date' && !dateFrom && !dateTo) throw bad('时间范围要填起止日期')

    const rows = []
    for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(datasetId)) {
      let values
      try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
      rows.push({ date: row.date || '', values })
    }
    if (!rows.length) throw bad('数据集没有行')
    // 先按股票 / 时间范围 / 行范围过滤（整段数据）
    let scoped = rows
    if (stockField && stockValue) {
      scoped = scoped.filter((row) => String(row.values[stockField] || '').includes(stockValue))
    }
    if (rangeMode === 'date') {
      scoped = scoped.filter((row) => {
        if (!row.date) return true
        if (dateFrom && row.date < dateFrom) return false
        if (dateTo && row.date > dateTo) return false
        return true
      })
    } else if (rangeMode === 'rows') {
      scoped = scoped.slice(rowStart - 1, rowEnd)
    }
    if (!scoped.length) throw bad('筛选后没有数据')
    const priceOf = (r) => Number(r.values[priceField])
    const hits = []
    let signals = 0
    let wins = 0
    const returns = []
    let best = null
    let worst = null
    for (let i = 0; i < scoped.length; i++) {
      const r = scoped[i]
      let ok = true
      for (const c of resolved) {
        const raw = r.values[str(c.field)]
        const n = Number(raw)
        const refField = str(c.refField)
        let cmp
        if (refField) {
          const factor = Number(c.refFactor)
          const base = Number(r.values[refField])
          cmp = base * (Number.isFinite(factor) && factor !== 0 ? factor : 1)
        } else {
          cmp = Number(c.value)
        }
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
          const b = refField ? String(r.values[refField] === undefined ? '' : r.values[refField]) : String(c.value)
          if (c.op === '==') res = a === b
          else if (c.op === '!=') res = a !== b
          else res = false
        }
        if (!res) { ok = false; break }
      }
      if (!ok) continue
      const j = holdDays === 0 ? scoped.length - 1 : i + holdDays
      if (j >= scoped.length) continue
      const p0 = priceOf(r)
      const p1 = priceOf(scoped[j])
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
      rows: scoped.length,
      signals,
      wins,
      winRate: signals ? wins / signals : 0,
      avgReturn: returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0,
      best: best === null ? 0 : best,
      worst: worst === null ? 0 : worst
    }
    const run = {
      stockField,
      stockValue,
      rangeMode,
      dateFrom,
      dateTo,
      rowStart,
      rowEnd,
      id: 'bt-' + Date.now(),
      at: new Date().toISOString(),
      mode: 'card',
      cardId: card.id,
      cardName: card.name,
      datasetId: ds.id,
      datasetName: ds.name,
      rows: scoped.length,
      holdDays,
      direction,
      priceField,
      conditions: resolved.map((c) => ({ field: str(c.field), op: str(c.op), value: c.value, valueUnit: str(c.valueUnit), refField: str(c.refField), refFactor: Number(c.refFactor) || 1 })),
      summary,
      sample: hits
    }
    state.backtests = [run].concat(state.backtests || []).slice(0, BACKTEST_KEEP)
    state.lastBacktest = run.id
    return state
  }

  function runPairBacktest(state, payload) {
    const datasetId = str(payload?.datasetId)
    const ds = dbLoadDatasets().find((d) => d.id === datasetId)
    if (!ds) throw bad('找不到数据集')
    const openCard = (state.cards || []).find((c) => c.id === str(payload?.pairOpenCardId))
    const closeCard = (state.cards || []).find((c) => c.id === str(payload?.pairCloseCardId))
    if (!openCard) throw bad('找不到开仓策略卡')
    if (!closeCard) throw bad('找不到平仓策略卡')
    const fields = Array.isArray(ds.fields) ? ds.fields : []
    const fieldKeys = new Set(fields.map((f) => f.key))
    const labelToKey = new Map(fields.map((f) => [f.label, f.key]))
    const activeConds = (list) => (Array.isArray(list) ? list.filter(isObject).filter((c) => c.enabled !== false) : [])
    const resolveConds = (list) => activeConds(list).map((c) => {
      const field = str(c.field)
      const refField = str(c.refField)
      const calcExpr = str(c.calcExpr).trim().slice(0, 200)
      const resolved = Object.assign({}, c, {
        field: labelToKey.get(field) || field,
        refField: refField ? (labelToKey.get(refField) || refField) : '',
        calcExpr
      })
      if (calcExpr) {
        const allowed = { ...Object.fromEntries(fields.map((f) => [f.key, 1])), ...Object.fromEntries(fields.filter((f) => f.label).map((f) => [f.label, 1])) }
        if (evalConditionExpr(calcExpr, allowed) === null) throw bad('条件「计算类」表达式写错了（只支持字段名、数字和 + - * / 括号）：' + calcExpr)
        resolved.refField = ''
        resolved.value = ''
        resolved.valueUnit = ''
      }
      return resolved
    }).filter((c) => fieldKeys.has(c.field) && (!c.refField || fieldKeys.has(c.refField)))
    const openRawGroups = Array.isArray(openCard.entryGroups) && openCard.entryGroups.length
      ? openCard.entryGroups
      : (Array.isArray(openCard.conditions) && openCard.conditions.length ? [{ logic: 'and', conditions: openCard.conditions }] : [])
    if (openRawGroups.some((g) => Array.isArray(g.steps) && g.steps.some((s) => Number(s.offset) > 0))) {
      throw bad('配对模式暂不支持时序情景；请用单卡回测')
    }
    if (Array.isArray(closeCard.entryGroups) && closeCard.entryGroups.some((g) => Array.isArray(g.steps) && g.steps.some((s) => Number(s.offset) > 0))) {
      throw bad('配对模式的平仓卡暂不支持时序情景；请用单卡回测')
    }
    const openGroups = openRawGroups.map((g) => ({
      logic: g.logic === 'or' ? 'or' : 'and',
      rawCount: activeConds(g.conditions).length,
      conditions: resolveConds(g.conditions || [])
    }))
    const openConds = openGroups.length ? openGroups[0].conditions : []
    const closeConds = resolveConds(closeCard.conditions)
    if (!openGroups.some((g) => g.conditions.length)) throw bad('开仓卡没有结构化条件')
    if (!closeConds.length) throw bad('平仓卡没有结构化条件')
    if (openGroups.some((g) => g.conditions.length !== g.rawCount)) throw bad('开仓卡有条件列不在表里')
    if (closeConds.length !== activeConds(closeCard.conditions).length) throw bad('平仓卡有条件列不在表里')
    if (openGroups.some((g) => g.conditions.some((c) => Number(c.fieldOffset) > 0 || Number(c.refOffset) > 0))
      || closeConds.some((c) => Number(c.fieldOffset) > 0 || Number(c.refOffset) > 0)) {
      throw bad('配对模式暂不支持条件里的「前N根」引用；请用单卡回测')
    }

    const priceField = str(payload?.priceField)
    if (!priceField || !fieldKeys.has(priceField)) throw bad('价格列不对')
    const stockField = str(payload?.stockField)
    const stockValue = str(payload?.stockValue)
    const rangeMode = ['all', 'date', 'rows'].includes(str(payload?.rangeMode)) ? str(payload.rangeMode) : 'all'
    const holdMax = Math.max(0, Math.min(10000, Math.round(num(payload?.holdMax, 0))))

    const rows = []
    for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(datasetId)) {
      let values
      try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
      rows.push({ date: row.date || '', values })
    }
    addRowOrdinals(rows)
    let scoped = rows
    if (stockField && stockValue) scoped = scoped.filter((row) => String(row.values[stockField] || '').includes(stockValue))
    if (rangeMode === 'date') {
      const from = str(payload?.dateFrom)
      const to = str(payload?.dateTo)
      scoped = scoped.filter((row) => (!from || !row.date || row.date >= from) && (!to || !row.date || row.date <= to))
    } else if (rangeMode === 'rows') {
      const a = Math.max(1, Math.round(num(payload?.rowStart, 1)))
      const b = Math.max(a, Math.round(num(payload?.rowEnd, 1000000)))
      scoped = scoped.slice(a - 1, b)
    }
    if (scoped.length < 3) throw bad('筛选后数据太少')

    const feeRates = feeRatesOfPayload(payload)
    const slip = Math.max(0, num(payload?.slip, 0))
    const priceOf = (row) => Number(row.values[priceField])
    // 下一根开盘价成交（没有开盘列时退回收盘价）
    const openField = fields.find((f) => /^开盘/.test(f.label))
    const openOf = (row) => {
      if (!openField) return priceOf(row)
      const v = Number(row.values[openField.key])
      return Number.isFinite(v) && v > 0 ? v : priceOf(row)
    }
    // 分时表要能显示到分钟：从「时间」列取完整时间（YYYY-MM-DD HH:MM）
    const timeField = fields.find((f) => /时间/.test(f.label)) || fields.find((f) => /日期/.test(f.label)) || null
    const minuteField = fields.find((f) => /分钟号/.test(f.label)) || null
    const whenOf = (row) => tradeTimeOf(row, timeField, minuteField)
    const match = (row, conds) => conds.every((c) => {
      const left = Number(row.values[c.field])
      let right
      if (c.calcExpr) {
        const vars = {}
        for (const f of fields) {
          const n = Number(row.values[f.key])
          if (Number.isFinite(n)) {
            vars[f.key] = n
            if (f.label) vars[f.label] = n
          }
        }
        right = evalConditionExpr(c.calcExpr, vars)
        if (right === null) right = NaN
      } else if (c.refField) {
        const factor = Number(c.refFactor)
        right = Number(row.values[c.refField]) * (Number.isFinite(factor) && factor !== 0 ? factor : 1)
      } else {
        right = Number(c.value)
      }
      if (!Number.isFinite(left) || !Number.isFinite(right)) {
        const a = String(row.values[c.field] === undefined ? '' : row.values[c.field])
        const b = c.refField ? String(row.values[c.refField] === undefined ? '' : row.values[c.refField]) : String(c.value)
        if (c.op === '==') return a === b
        if (c.op === '!=') return a !== b
        return false
      }
      if (c.op === '>') return left > right
      if (c.op === '<') return left < right
      if (c.op === '>=') return left >= right
      if (c.op === '<=') return left <= right
      if (c.op === '==') return left === right
      return left !== right
    })

    const noOvernight = openCard.noOvernight === true || payload?.noOvernight === true
    const trades = []
    let i = 0
    while (i < scoped.length - 2 && trades.length < 2000) {
      let openGi = -1
      for (let gi = 0; gi < openGroups.length; gi += 1) {
        const g = openGroups[gi]
        if (!g.conditions.length) continue
        if (g.logic === 'or' ? g.conditions.some((c) => match(scoped[i], [c])) : match(scoped[i], g.conditions)) { openGi = gi; break }
      }
      if (openGi < 0) { i += 1; continue }
      const sameBar = payload && payload.entryMode === 'same'
      const entryIdx = sameBar ? i : i + 1
      if (entryIdx >= scoped.length) break
      const entryPrice = sameBar || payload?.entryMode === 'nextClose' ? priceOf(scoped[entryIdx]) : openOf(scoped[entryIdx])
      if (!Number.isFinite(entryPrice) || entryPrice <= 0) { i += 1; continue }
      const buyPrice = entryPrice + slip
      const entryCost = buyPrice * (1 + feeRates.buyRate)
      const lastIdx = scoped.length - 1
      let limit = holdMax > 0 ? Math.min(lastIdx, entryIdx + holdMax) : lastIdx
      const entryDay = String(scoped[entryIdx].date || '').slice(0, 10)
      let pairDayEnd = -1
      if (noOvernight) {
        pairDayEnd = entryIdx
        while (pairDayEnd + 1 < scoped.length && String(scoped[pairDayEnd + 1].date || '').slice(0, 10) === entryDay) pairDayEnd += 1
        limit = Math.min(limit, pairDayEnd)
        if (limit <= entryIdx) { i = entryIdx + 1; continue }
      }
      let exitIdx = -1
      let exitAtOpen = false
      const closeAny = closeCard.exitLogic === 'or'
      let pairReason = 'maxHold'
      let pairReasonDetail = '达到最大持有 / 数据末尾'
      const keyToLabelP = new Map(fields.map((f) => [f.key, f.label]))
      const condLabelP = (c) => {
        const left = keyToLabelP.get(c.field) || c.field
        const unit = c.valueUnit || defaultConditionUnit(left)
        const right = c.calcExpr
          ? '计算类（' + c.calcExpr + '）'
          : (c.refField
              ? (keyToLabelP.get(c.refField) || c.refField) + ' × ' + (Number.isFinite(Number(c.refFactor)) && Number(c.refFactor) !== 0 ? Number(c.refFactor) : 1)
              : String(c.value) + (unit && String(c.value).trim() !== '' ? unit : ''))
        return left + ' ' + c.op + ' ' + right
      }
      for (let j = entryIdx + 1; j <= limit; j += 1) {
        const matched = closeAny
          ? closeConds.filter((c) => match(scoped[j], [c]))
          : (match(scoped[j], closeConds) ? closeConds : [])
        if (matched.length) {
          exitAtOpen = j + 1 <= limit && j + 1 <= lastIdx
          exitIdx = Math.min(j + 1, lastIdx, limit)
          pairReason = 'exit'
          pairReasonDetail = '平仓卡：' + matched.map(condLabelP).join(' 且 ')
          break
        }
      }
      if (exitIdx < 0) {
        exitIdx = limit
        exitAtOpen = false
        const hitDayEnd = noOvernight && pairDayEnd > entryIdx && limit >= pairDayEnd
        pairReason = hitDayEnd ? 'dayEnd' : 'maxHold'
        pairReasonDetail = hitDayEnd ? '当日清仓（今天最后一根）' : '到期离场（' + (holdMax > 0 ? '持有上限 ' + holdMax + ' 根' : '数据末尾') + '）'
      }
      const exitPrice = exitAtOpen ? openOf(scoped[exitIdx]) : priceOf(scoped[exitIdx])
      if (!Number.isFinite(exitPrice) || exitPrice <= 0) { i = exitIdx + 1; continue }
      let ddPeak = entryPrice
      let tradeMaxDd = 0
      const observeDd = (p) => {
        if (!Number.isFinite(p) || p <= 0) return
        if (p > ddPeak) ddPeak = p
        tradeMaxDd = Math.max(tradeMaxDd, (ddPeak - p) / ddPeak)
      }
      const ddLastBar = exitAtOpen ? exitIdx - 1 : exitIdx
      for (let k = entryIdx; k <= ddLastBar && k < scoped.length; k += 1) observeDd(priceOf(scoped[k]))
      observeDd(exitPrice)
      trades.push({
        openDate: scoped[entryIdx].date,
        openAt: whenOf(scoped[entryIdx]),
        openPrice: Math.round(entryPrice * 1000) / 1000,
        closeDate: scoped[exitIdx].date,
        closeAt: whenOf(scoped[exitIdx]),
        closePrice: Math.round(exitPrice * 1000) / 1000,
        bars: exitIdx - entryIdx,
        ret: Math.round(((Math.max(0, exitPrice - slip) * (1 - feeRates.sellRate)) / entryCost - 1) * 1000000) / 1000000,
        grossRet: Math.round((exitPrice / entryPrice - 1) * 1000000) / 1000000,
        maxDrawdown: Math.round(tradeMaxDd * 1000000) / 1000000,
        entryGroup: openGi + 1,
        entryDetail: '入场情景 ' + (openGi + 1) + '（' + (openGroups[openGi].logic === 'or' ? '或' : '且') + '）',
        exitGroup: 0,
        reason: pairReason,
        reasonDetail: pairReasonDetail
      })
      i = exitIdx + 1
    }
    if (!trades.length) throw bad('没有出现完整的配对交易')

    const rets = trades.map((t) => t.ret)
    const wins = rets.filter((r) => r > 0).length
    const summary = {
      rows: scoped.length,
      computed: trades.length,
      trades: trades.length,
      wins,
      winRate: wins / trades.length,
      avgReturn: rets.reduce((a, b) => a + b, 0) / trades.length,
      best: Math.max.apply(null, rets),
      worst: Math.min.apply(null, rets),
      avgBars: Math.round(trades.reduce((a, b) => a + b.bars, 0) / trades.length)
    }
    Object.assign(summary, metricsFromReturns(rets))
    const maxTradeDd = maxTradeDrawdownOf(trades)
    if (maxTradeDd !== null) summary.maxDrawdown = maxTradeDd
    const run = {
      id: 'bt-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 6),
      at: new Date().toISOString(),
      mode: 'pair',
      cardId: openCard.id,
      cardName: openCard.name + ' → ' + closeCard.name,
      pairOpenCardId: openCard.id,
      pairCloseCardId: closeCard.id,
      holdMax, feeModel: feeRates.model, feeSide: feeRates.model ? undefined : feeRates.buyRate, slip,
      datasetId: ds.id,
      datasetName: ds.name,
      rows: scoped.length,
      stockField,
      stockValue,
      rangeMode,
      dateFrom: str(payload?.dateFrom),
      dateTo: str(payload?.dateTo),
      rowStart: Math.max(1, Math.round(num(payload?.rowStart, 1))),
      rowEnd: Math.max(1, Math.round(num(payload?.rowEnd, 1000000))),
      holdDays: holdMax || 0,
      direction: 'buy',
      priceField,
      entryMode: normalizeEntryMode(payload?.entryMode),
      batchId: str(payload?.batchId).slice(0, 80),
      conditions: openConds,
      entryConditions: openConds,
      exitConditions: closeConds,
      summary,
      sample: trades.slice(0, 50),
      trades: trades.slice(0, 2000)
    }
    state.backtests = [run].concat(state.backtests || []).slice(0, BACKTEST_KEEP)
    state.lastBacktest = run.id
    return state
  }

  function runCardStrategy(state, payload) {
    const ds = dbLoadDatasets().find((d) => d.id === str(payload?.datasetId))
    if (!ds) throw bad('找不到数据集')
    let card = (state.cards || []).find((c) => c.id === str(payload?.cardId))
    if (!card) throw bad('找不到策略卡')
    let incomingRule = payload?.ruleSnapshot
    if (typeof incomingRule === 'string') {
      try { incomingRule = JSON.parse(incomingRule) } catch { throw bad('规则快照不是合法 JSON') }
    }
    if (isObject(incomingRule)) {
      const nextEntryGroups = incomingRule.entryGroups !== undefined ? incomingRule.entryGroups : card.entryGroups
      const nextExitGroups = incomingRule.exitGroups !== undefined ? incomingRule.exitGroups : card.exitGroups
      const nextCard = normalizeCard(Object.assign({}, card, {
        filters: incomingRule.filters !== undefined ? incomingRule.filters : card.filters,
        entryGroups: nextEntryGroups,
        exitGroups: nextExitGroups,
        conditions: Array.isArray(nextEntryGroups) && nextEntryGroups.length ? (nextEntryGroups[0].conditions || []) : [],
        exitConditions: Array.isArray(nextExitGroups) && nextExitGroups.length ? (nextExitGroups[0].conditions || []) : [],
        stopConditions: incomingRule.stopConditions !== undefined ? incomingRule.stopConditions : card.stopConditions,
        exitLogic: incomingRule.exitLogic !== undefined ? incomingRule.exitLogic : card.exitLogic,
        noOvernight: incomingRule.noOvernight !== undefined ? incomingRule.noOvernight : card.noOvernight
      }))
      if (!nextCard) throw bad('规则快照无效')
      card = nextCard
    }
    let incomingBase = payload?.ruleBaseSnapshot
    if (typeof incomingBase === 'string') {
      try { incomingBase = JSON.parse(incomingBase) } catch { incomingBase = null }
    }
    const fields = Array.isArray(ds.fields) ? ds.fields : []
    const fieldKeys = new Set(fields.map((f) => f.key))
    const labelToKey = new Map(fields.map((f) => [f.label, f.key]))
    // 持仓计算类：回测时按每笔持仓临时计算，不是数据表列，也和持仓页/数据库「持仓」表无关
    const DYN_FIELDS = ['现价', '成本价', '持仓成本', '入场价', '持仓涨幅', '持仓跌幅', '持有根数', '持仓最高价', '持仓最低价', '最高浮盈', '最大浮亏', '回撤']
    const isCondField = (name) => fieldKeys.has(name) || DYN_FIELDS.includes(name)
    const resolve = (list) => normalizeConditionList(list).map((c) => {
      let value = c.value
      let refField = c.refField
      // 兼容用户填反：数字填到了「比较列」
      if (refField && !String(value).trim() && Number.isFinite(Number(refField))) {
        value = refField
        refField = ''
      }
      // 兼容用户填反：列名填到了「比较值」
      if (!refField && value && !Number.isFinite(Number(value))) {
        const asField = labelToKey.get(value) || (fieldKeys.has(value) ? value : '')
        if (asField) { refField = asField; value = '' }
      }
      const resolved = Object.assign({}, c, {
        field: labelToKey.get(c.field) || c.field,
        refField: refField ? (labelToKey.get(refField) || refField) : '',
        value
      })
      const calcExpr = str(resolved.calcExpr).trim().slice(0, 200)
      if (calcExpr) {
        const allowed = {}
        for (const f of fields) {
          if (f.key) allowed[f.key] = 1
          if (f.label) allowed[f.label] = 1
        }
        for (const name of DYN_FIELDS) allowed[name] = 1
        if (evalConditionExpr(calcExpr, allowed) === null) {
          throw bad('条件「计算类」表达式写错了（只支持字段名、数字和 + - * / 括号）：' + calcExpr)
        }
        resolved.calcExpr = calcExpr
        resolved.refField = ''
        resolved.refOffset = 0
        resolved.refFactor = 1
        resolved.value = ''
        resolved.valueUnit = ''
      }
      if (resolved.fieldOffset > 0 && DYN_FIELDS.includes(resolved.field)) throw bad('持仓计算类字段不支持取前N根：' + resolved.field)
      if (resolved.refField && resolved.refOffset > 0 && DYN_FIELDS.includes(resolved.refField)) throw bad('持仓计算类字段不支持取前N根：' + resolved.refField)
      return resolved
    }).filter((c) => isCondField(c.field) && (!c.refField || isCondField(c.refField)))
    // 情景支持单根（conditions）或时序（steps：锚点 offset=0 + 后续偏移）
    const buildScenario = (g, fallbackLogic) => {
      const legacyStep = {
        offset: 0,
        logic: str(g.logic) === 'or' ? 'or' : (fallbackLogic === 'or' ? 'or' : 'and'),
        conditions: g.conditions || []
      }
      const buildStep = (s) => {
        const rawConds = Array.isArray(s.conditions) ? s.conditions.filter(isObject) : []
        return {
          offset: Math.max(0, Math.min(CARD_SEQ_MAX_OFFSET, Math.round(num(s.offset, 0)))),
          logic: str(s.logic) === 'or' ? 'or' : 'and',
          rawCount: rawConds.length,
          conditions: resolve(rawConds)
        }
      }
      const useSteps = Array.isArray(g.steps) && g.steps.length > 0
      let steps = (useSteps ? g.steps : [legacyStep]).filter(isObject).map(buildStep).filter((s) => s.rawCount > 0)
      if (useSteps && !steps.length) {
        steps = [buildStep(legacyStep)].filter((s) => s.rawCount > 0)
      }
      steps.sort((a, b) => a.offset - b.offset)
      if (useSteps && steps.length && !steps.some((s) => s.offset === 0)) steps = []
      return {
        steps,
        logic: steps.length ? steps[0].logic : legacyStep.logic,
        conditions: steps.length ? steps[0].conditions : [],
        invalid: steps.some((s) => s.conditions.length !== s.rawCount)
      }
    }
    const rawEntryGroups = Array.isArray(card.entryGroups) && card.entryGroups.length
      ? card.entryGroups
      : (Array.isArray(card.conditions) && card.conditions.length ? [{ logic: 'and', conditions: card.conditions }] : [])
    const entryGroups = rawEntryGroups.map((g) => buildScenario(g, 'and'))
    const entry = entryGroups.length ? entryGroups[0].conditions : []
    const anyEntry = entryGroups.some((g) => g.steps.length)
    const rawExitGroups = Array.isArray(card.exitGroups) && card.exitGroups.length
      ? card.exitGroups
      : (Array.isArray(card.exitConditions) && card.exitConditions.length
        ? [{ logic: card.exitLogic === 'or' ? 'or' : 'and', conditions: card.exitConditions }]
        : [])
    const exitGroups = rawExitGroups.map((g) => buildScenario(g, card.exitLogic))
    const exitC = exitGroups.length ? exitGroups[0].conditions : []
    const anyExit = exitGroups.some((g) => g.steps.length)
    const filters = resolve(card.filters)
    const stopC = resolve(card.stopConditions)
    const isSellCard = card.action === 'sell'
    if (!anyEntry && !anyExit) throw bad('这张卡还没有入场/出场信号，只有过滤不能回测')
    if (entryGroups.some((g) => g.invalid)) throw bad('入场条件有列不在表里')
    if (exitGroups.some((g) => g.invalid)) throw bad('出场条件有列不在表里')
    if (filters.length !== (card.filters || []).length) throw bad('过滤条件有列不在表里')

    const priceField = str(payload?.priceField)
    if (!priceField || !fieldKeys.has(priceField)) throw bad('价格列不对')
    const holdDays = Math.max(0, Math.round(num(payload?.holdDays, card.holdDays || 30)))
    const timeField = fields.find((f) => /时间/.test(f.label)) || fields.find((f) => /日期/.test(f.label)) || null
    const minuteField = fields.find((f) => /分钟号/.test(f.label)) || null
    const whenOf = (row) => tradeTimeOf(row, timeField, minuteField)
    const rows = []
    for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(ds.id)) {
      let values
      try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
      rows.push({ date: row.date || '', values })
    }
    addRowOrdinals(rows)
    let scoped = rows
    const stockField = str(payload?.stockField)
    const stockValue = str(payload?.stockValue)
    if (stockField && stockValue) scoped = scoped.filter((row) => String(row.values[stockField] || '').includes(stockValue))
    const rangeMode = ['all', 'date', 'rows'].includes(str(payload?.rangeMode)) ? str(payload.rangeMode) : 'all'
    if (rangeMode === 'date') {
      const from = str(payload?.dateFrom)
      const to = str(payload?.dateTo)
      scoped = scoped.filter((row) => (!from || !row.date || row.date >= from) && (!to || !row.date || row.date <= to))
    } else if (rangeMode === 'rows') {
      const a = Math.max(1, Math.round(num(payload?.rowStart, 1)))
      const b = Math.max(a, Math.round(num(payload?.rowEnd, 1000000)))
      scoped = scoped.slice(a - 1, b)
    }
    if (scoped.length < 3) throw bad('筛选后数据太少')

    const feeRates = feeRatesOfPayload(payload)
    const slip = Math.max(0, num(payload?.slip, 0))
    const priceOf = (row) => Number(row.values[priceField])
    // 下一根开盘价成交（没有开盘列时退回收盘价）
    const openField = fields.find((f) => /^开盘/.test(f.label))
    const openOf = (row) => {
      if (!openField) return priceOf(row)
      const v = Number(row.values[openField.key])
      return Number.isFinite(v) && v > 0 ? v : priceOf(row)
    }
    // 持仓最高/最低价：有「最高/最低」列就用它，否则退回价格列
    const highField = fields.find((f) => /^最高/.test(f.label))
    const lowField = fields.find((f) => /^最低/.test(f.label))
    const highOf = (row) => {
      const v = highField ? Number(row.values[highField.key]) : NaN
      return Number.isFinite(v) && v > 0 ? v : priceOf(row)
    }
    const lowOf = (row) => {
      const v = lowField ? Number(row.values[lowField.key]) : NaN
      return Number.isFinite(v) && v > 0 ? v : priceOf(row)
    }
    const matchCond = (row, c, ctx, rowIndex) => {
      let left
      let leftRaw
      const dynValue = (name) => {
        const px = priceOf(row)
        if (name === '现价') return px
        if (name === '成本价' || name === '持仓成本') return ctx && ctx.entry ? ctx.entry : NaN
        if (name === '入场价') return ctx && ctx.entryPrice ? ctx.entryPrice : NaN
        if (name === '持有根数') return ctx && ctx.heldBars !== undefined ? ctx.heldBars : NaN
        if (name === '持仓最高价') return ctx && ctx.high !== undefined ? ctx.high : NaN
        if (name === '持仓最低价') return ctx && ctx.low !== undefined ? ctx.low : NaN
        if (name === '持仓涨幅') return ctx && ctx.entry ? (px / ctx.entry - 1) * 100 : NaN
        if (name === '持仓跌幅') return ctx && ctx.entry ? (1 - px / ctx.entry) * 100 : NaN
        if (name === '最高浮盈') return ctx && ctx.entry && ctx.high !== undefined ? (ctx.high / ctx.entry - 1) * 100 : NaN
        if (name === '最大浮亏') return ctx && ctx.entry && ctx.low !== undefined ? (1 - ctx.low / ctx.entry) * 100 : NaN
        if (name === '回撤') return ctx && ctx.high ? (1 - px / ctx.high) * 100 : NaN
        return undefined
      }
      const fieldLag = Math.max(0, Math.round(Number(c.fieldOffset) || 0))
      const refLag = Math.max(0, Math.round(Number(c.refOffset) || 0))
      const lagRowOf = (lag) => {
        if (rowIndex === undefined || rowIndex - lag < 0) return null
        return scoped[rowIndex - lag] || null
      }
      if (fieldLag > 0) {
        if (DYN_FIELDS.includes(c.field)) return false
        const lagRow = lagRowOf(fieldLag)
        if (!lagRow) return false
        leftRaw = lagRow.values[c.field]
        left = Number(leftRaw)
      } else {
        const dv = dynValue(c.field)
        if (dv !== undefined) left = dv
        else left = Number(row.values[c.field])
        leftRaw = row.values[c.field]
      }
      let right
      let rightRaw
      if (c.calcExpr) {
        const vars = {}
        for (const f of fields) {
          const n = Number(row.values[f.key])
          if (Number.isFinite(n)) {
            vars[f.key] = n
            if (f.label) vars[f.label] = n
          }
        }
        for (const name of DYN_FIELDS) {
          const dv = dynValue(name)
          if (dv !== undefined && Number.isFinite(dv)) vars[name] = dv
        }
        right = evalConditionExpr(c.calcExpr, vars)
        if (right === null) right = NaN
        rightRaw = c.calcExpr
      } else if (c.refField) {
        const factor = Number(c.refFactor)
        const factorUse = Number.isFinite(factor) && factor !== 0 ? factor : 1
        if (refLag > 0) {
          if (DYN_FIELDS.includes(c.refField)) return false
          const lagRow = lagRowOf(refLag)
          if (!lagRow) return false
          rightRaw = lagRow.values[c.refField]
          right = Number(rightRaw) * factorUse
        } else {
          const rv = dynValue(c.refField)
          right = (rv !== undefined ? rv : Number(row.values[c.refField])) * factorUse
          rightRaw = row.values[c.refField]
        }
      } else {
        right = Number(c.value)
        rightRaw = c.value
      }
      if (!Number.isFinite(left) || !Number.isFinite(right)) {
        const a = String(leftRaw === undefined ? '' : leftRaw)
        const b = String(rightRaw === undefined ? '' : rightRaw)
        if (c.op === '==') return a === b
        if (c.op === '!=') return a !== b
        return false
      }
      if (c.op === '>') return left > right
      if (c.op === '<') return left < right
      if (c.op === '>=') return left >= right
      if (c.op === '<=') return left <= right
      if (c.op === '==') return left === right
      return left !== right
    }
    const passFilterAt = (idx) => filters.every((c) => !c || c.enabled === false || matchCond(scoped[idx], c, undefined, idx))
    const condsMatch = (row, conds, logic, ctx, rowIndex) => {
      const active = (conds || []).filter((c) => c && c.enabled !== false)
      if (!active.length) return false
      return logic === 'or'
        ? active.some((c) => matchCond(row, c, ctx, rowIndex))
        : active.every((c) => matchCond(row, c, ctx, rowIndex))
    }
    // 时序情景在 idx 这根核对完时是否成立：锚点在 idx - 最大偏移，各 step 在锚点 + offset 那一根核对
    const groupHitAt = (g, idx, ctxGetter, minAnchorIdx) => {
      if (!g.steps.length) return false
      const maxOffset = g.steps[g.steps.length - 1].offset
      if (idx < maxOffset) return false
      const anchorIdx = idx - maxOffset
      if (minAnchorIdx !== undefined && anchorIdx < minAnchorIdx) return false
      for (const step of g.steps) {
        const rowIdx = anchorIdx + step.offset
        const row = scoped[rowIdx]
        if (!row) return false
        const ctx = typeof ctxGetter === 'function' ? ctxGetter(rowIdx) : ctxGetter
        if (!condsMatch(row, step.conditions, step.logic, ctx, rowIdx)) return false
      }
      return true
    }
    const entryHitAt = (idx) => entryGroups.some((g) => groupHitAt(g, idx))

    const noOvernight = card.noOvernight === true || payload?.noOvernight === true
    let trades = []
    if (!isSellCard && anyEntry && anyExit) {
      if (stopC.length !== (card.stopConditions || []).length) throw bad('兜底/止损条件有列不在表里')
      const keyToLabel = new Map(fields.map((f) => [f.key, f.label]))
      const condLabel = (c) => {
        const lagPrefix = (n) => (Number(n) > 0 ? '前' + Number(n) + '根' : '')
        const left = lagPrefix(c.fieldOffset) + (keyToLabel.get(c.field) || c.field)
        const unit = c.valueUnit || defaultConditionUnit(keyToLabel.get(c.field) || c.field)
        const right = c.calcExpr
          ? '计算类（' + c.calcExpr + '）'
          : (c.refField
              ? lagPrefix(c.refOffset) + (keyToLabel.get(c.refField) || c.refField) + ' × ' + (Number.isFinite(Number(c.refFactor)) && Number(c.refFactor) !== 0 ? Number(c.refFactor) : 1)
              : String(c.value) + (unit && String(c.value).trim() !== '' ? unit : ''))
        return left + ' ' + c.op + ' ' + right
      }
      const logicText = (logic) => (logic === 'or' ? '或' : '且')
      const stepText = (step) => {
        const active = (step.conditions || []).filter((c) => c && c.enabled !== false)
        const prefix = step.offset === 0 ? '锚点（+0根，' : '锚点后+' + step.offset + '根（'
        return prefix + logicText(step.logic) + '）：' + active.map(condLabel).join(step.logic === 'or' ? ' 或 ' : ' 且 ')
      }
      const groupText = (g, gi, kind) => {
        const prefix = kind === 'entry' ? '入场情景 ' + (gi + 1) : '情景' + (gi + 1)
        if (g.steps.length === 1) {
          const s = g.steps[0]
          const active = (s.conditions || []).filter((c) => c && c.enabled !== false)
          return prefix + '（' + logicText(s.logic) + '）：' + active.map(condLabel).join(s.logic === 'or' ? ' 或 ' : ' 且 ')
        }
        return prefix + '（时序）：' + g.steps.map(stepText).join('；')
      }
      const entryGroupOfAt = (idx) => {
        for (let gi = 0; gi < entryGroups.length; gi += 1) {
          if (groupHitAt(entryGroups[gi], idx)) return gi
        }
        return -1
      }
      const entryGroupText = (gi) => groupText(entryGroups[gi], gi, 'entry')
      let i = 0
      let entrySkippedByHolding = 0
      while (i < scoped.length - 2 && trades.length < 2000) {
        const egi = entryGroupOfAt(i)
        if (egi < 0 || !passFilterAt(i)) { i += 1; continue }
        const entryDetail = entryGroupText(egi)
        const sameBar = payload && payload.entryMode === 'same'
        const entryIdx = sameBar ? i : i + 1
        if (entryIdx >= scoped.length) break
        const entryPrice = sameBar || payload?.entryMode === 'nextClose' ? priceOf(scoped[entryIdx]) : openOf(scoped[entryIdx])
        if (!Number.isFinite(entryPrice) || entryPrice <= 0) { i += 1; continue }
        const buyPrice = entryPrice + slip
        const entryCost = buyPrice * (1 + feeRates.buyRate)
        const lastIdx = scoped.length - 1
        let limit = holdDays > 0 ? Math.min(lastIdx, entryIdx + holdDays) : lastIdx
        const entryDay = String(scoped[entryIdx].date || '').slice(0, 10)
        // 当日清仓（不留隔夜）：可持有范围截到入场当天最后一根
        let dayEnd = -1
        if (noOvernight) {
          dayEnd = entryIdx
          while (dayEnd + 1 < scoped.length && String(scoped[dayEnd + 1].date || '').slice(0, 10) === entryDay) dayEnd += 1
          limit = Math.min(limit, dayEnd)
          if (limit <= entryIdx) { i = entryIdx + 1; continue }
        }
        let exitIdx = -1
        let exitAtOpen = false
        let reason = 'maxHold'
        let reasonDetail = ''
        let exitGroup = 0
        let runHigh = entryPrice
        let runLow = entryPrice
        const highSeq = [entryPrice]
        const lowSeq = [entryPrice]
        const ctxAt = (r) => {
          const k = r - entryIdx
          return {
            entry: entryCost, entryPrice, heldBars: k,
            high: k <= 0 ? entryPrice : highSeq[k],
            low: k <= 0 ? entryPrice : lowSeq[k]
          }
        }
        for (let j = entryIdx + 1; j <= limit; j += 1) {
          runHigh = Math.max(runHigh, highOf(scoped[j]))
          runLow = Math.min(runLow, lowOf(scoped[j]))
          highSeq[j - entryIdx] = runHigh
          lowSeq[j - entryIdx] = runLow
          const ctx = { entry: entryCost, entryPrice, heldBars: j - entryIdx, high: runHigh, low: runLow }
          if (stopC.length) {
            const stopHit = stopC.find((c) => c && c.enabled !== false && matchCond(scoped[j], c, ctx, j))
            if (stopHit) {
              exitAtOpen = j + 1 <= limit && j + 1 <= lastIdx
              exitIdx = Math.min(j + 1, lastIdx, limit)
              reason = 'stop'
              reasonDetail = '兜底：' + condLabel(stopHit)
              break
            }
          }
          const matchedGroups = []
          exitGroups.forEach((g, gi) => {
            if (groupHitAt(g, j, ctxAt, entryIdx)) matchedGroups.push({ gi })
          })
          if (matchedGroups.length) {
            exitAtOpen = j + 1 <= limit && j + 1 <= lastIdx
            exitIdx = Math.min(j + 1, lastIdx, limit)
            reason = 'exit'
            exitGroup = matchedGroups[0].gi + 1
            reasonDetail = '出场：' + matchedGroups.map((m) => groupText(exitGroups[m.gi], m.gi, 'exit')).join('；')
            break
          }
        }
        if (exitIdx < 0) {
          exitIdx = limit
          exitAtOpen = false
          const hitDayEnd = noOvernight && dayEnd > entryIdx && limit >= dayEnd
          reason = hitDayEnd ? 'dayEnd' : 'maxHold'
          reasonDetail = hitDayEnd
            ? '当日清仓（今天最后一根）'
            : '到期离场（' + (holdDays > 0 ? '持有上限 ' + holdDays + ' 根' : '数据末尾') + '）'
        }
        const exitFill = exitAtOpen ? openOf(scoped[exitIdx]) : priceOf(scoped[exitIdx])
        const sellPrice = Math.max(0, exitFill - slip)
        const grossRet = exitFill / entryPrice - 1
        const netRet = (sellPrice * (1 - feeRates.sellRate)) / entryCost - 1
        let ddPeak = entryPrice
        let tradeMaxDd = 0
        const observeDd = (p) => {
          if (!Number.isFinite(p) || p <= 0) return
          if (p > ddPeak) ddPeak = p
          tradeMaxDd = Math.max(tradeMaxDd, (ddPeak - p) / ddPeak)
        }
        const ddLastBar = exitAtOpen ? exitIdx - 1 : exitIdx
        for (let k = entryIdx; k <= ddLastBar && k < scoped.length; k += 1) observeDd(priceOf(scoped[k]))
        observeDd(exitFill)
        trades.push({ openDate: scoped[entryIdx].date, openAt: whenOf(scoped[entryIdx]), openPrice: Math.round(entryPrice * 1000) / 1000, closeDate: scoped[exitIdx].date, closeAt: whenOf(scoped[exitIdx]), closePrice: Math.round(exitFill * 1000) / 1000, bars: exitIdx - entryIdx, ret: Math.round(netRet * 1000000) / 1000000, grossRet: Math.round(grossRet * 1000000) / 1000000, maxDrawdown: Math.round(tradeMaxDd * 1000000) / 1000000, reason, reasonDetail, entryGroup: egi + 1, entryDetail, exitGroup })
        // 单持仓：持仓区间（含离场根）里再次出现的入场信号不会成交，单独计数方便解释“样本”差异
        for (let k = i + 1; k <= exitIdx; k += 1) {
          if (entryHitAt(k) && passFilterAt(k)) entrySkippedByHolding += 1
        }
        i = exitIdx + 1
      }
      if (!trades.length) throw bad('没有出现完整的配对交易')
      // 入场条件一共命中多少次（不受「持仓中不重复开仓」限制），方便对比 交易笔数
      let entrySignals = 0
      for (let k = 0; k < scoped.length; k += 1) { if (entryHitAt(k) && passFilterAt(k)) entrySignals += 1 }
      const rets = trades.map((t) => t.ret)
      const wins = rets.filter((r) => r > 0).length
      const summary = {
        rows: scoped.length, computed: trades.length, trades: trades.length, entrySignals, skippedByHolding: entrySkippedByHolding,
        wins, winRate: wins / trades.length,
        avgReturn: rets.reduce((a, b) => a + b, 0) / trades.length, best: Math.max.apply(null, rets), worst: Math.min.apply(null, rets),
        avgBars: Math.round(trades.reduce((a, b) => a + b.bars, 0) / trades.length),
        stopExits: trades.filter((t) => t.reason === 'stop').length
      }
      Object.assign(summary, metricsFromReturns(rets))
      const maxTradeDd = maxTradeDrawdownOf(trades)
      if (maxTradeDd !== null) summary.maxDrawdown = maxTradeDd
      const nextRuleSnapshot = cardRuleSnapshot(card)
      const ruleDiff = isObject(incomingBase) ? ruleDiffOf(incomingBase, nextRuleSnapshot) : null
      const run = {
        id: 'bt-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 6),
        at: new Date().toISOString(), mode: 'pair', cardId: card.id, cardName: card.name,
        datasetId: ds.id, datasetName: ds.name, rows: scoped.length,
        stockField, stockValue, rangeMode, dateFrom: str(payload?.dateFrom), dateTo: str(payload?.dateTo),
        rowStart: Math.max(1, Math.round(num(payload?.rowStart, 1))), rowEnd: Math.max(1, Math.round(num(payload?.rowEnd, 1000000))),
        holdDays, entryMode: normalizeEntryMode(payload?.entryMode), batchId: str(payload?.batchId).slice(0, 80), noOvernight, feeModel: feeRates.model, feeSide: feeRates.model ? undefined : feeRates.buyRate, slip, ruleSnapshot: nextRuleSnapshot, ruleBaseSnapshot: isObject(incomingBase) ? incomingBase : null, ruleDiff, entryGroups: rawEntryGroups.map((g) => Object.assign({ logic: g.logic === 'or' ? 'or' : 'and', conditions: g.conditions || [] }, Array.isArray(g.steps) && g.steps.length ? { steps: g.steps } : {})), exitLogic: card.exitLogic === 'or' ? 'or' : 'and', exitGroups: rawExitGroups.map((g) => Object.assign({ logic: g.logic === 'or' ? 'or' : 'and', conditions: g.conditions || [] }, Array.isArray(g.steps) && g.steps.length ? { steps: g.steps } : {})), direction: 'buy', priceField, conditions: entry.concat(exitC), entryConditions: entry, exitConditions: exitC,
        summary,
        sample: trades.slice(0, 50), trades: trades.slice(0, 2000)
      }
      state.backtests = [run].concat(state.backtests || []).slice(0, BACKTEST_KEEP)
      state.lastBacktest = run.id
      return state
    }

    const signalGroups = anyEntry ? entryGroups : exitGroups
    const signalList = signalGroups.flatMap((g) => g.steps.flatMap((s) => s.conditions))
    const direction = isSellCard ? 'sell' : (anyEntry ? 'buy' : 'sell')
    const signalHitAt = (idx) => signalGroups.some((g) => groupHitAt(g, idx))
    let signals = 0
    const samples = []
    const rets = []
    for (let i = 0; i < scoped.length - 1; i += 1) {
      const singleHit = signalHitAt(i)
      if (!singleHit || (anyEntry && !passFilterAt(i))) continue
      const baseIdx = i
      const j = holdDays === 0 ? scoped.length - 1 : Math.min(scoped.length - 1, i + holdDays)
      if (j <= baseIdx) continue
      const p0 = priceOf(scoped[baseIdx])
      const p1 = priceOf(scoped[j])
      if (!Number.isFinite(p0) || !Number.isFinite(p1) || p0 <= 0) continue
      let ret = p1 / p0 - 1
      if (direction === 'sell') ret = -ret
      signals += 1
      rets.push(ret)
      if (samples.length < 50) samples.push({ date: scoped[baseIdx].date, at: whenOf(scoped[baseIdx]), price: Math.round(p0 * 1000) / 1000, next: Math.round(p1 * 1000) / 1000, ret: Math.round(ret * 1000000) / 1000000 })
    }
    if (!signals) throw bad('没有触发信号')
    const wins = rets.filter((r) => r > 0).length
    const summary = {
      rows: scoped.length, computed: signals, signals, wins, winRate: wins / signals,
      avgReturn: rets.reduce((a, b) => a + b, 0) / signals, best: Math.max.apply(null, rets), worst: Math.min.apply(null, rets)
    }
    Object.assign(summary, metricsFromReturns(rets))
    const run = {
      id: 'bt-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 6),
      at: new Date().toISOString(), mode: 'card', cardId: card.id, cardName: card.name,
      datasetId: ds.id, datasetName: ds.name, rows: scoped.length,
      stockField, stockValue, rangeMode, dateFrom: str(payload?.dateFrom), dateTo: str(payload?.dateTo),
      rowStart: Math.max(1, Math.round(num(payload?.rowStart, 1))), rowEnd: Math.max(1, Math.round(num(payload?.rowEnd, 1000000))),
      holdDays, entryMode: normalizeEntryMode(payload?.entryMode), batchId: str(payload?.batchId).slice(0, 80), direction, priceField, conditions: signalList,
      summary,
      sample: samples
    }
    state.backtests = [run].concat(state.backtests || []).slice(0, BACKTEST_KEEP)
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
    saveLocalTemplate(state, payload) {
      const t = isObject(payload?.template) ? payload.template : null
      if (!t) throw bad('模板内容不对')
      const name = str(t.name).trim().slice(0, 60)
      if (!name) throw bad('模板名称不能为空')
      const steps = Array.isArray(t.steps) ? t.steps.filter(isObject) : []
      if (!steps.length) throw bad('规则明细不能为空')
      const clean = {
        name,
        description: str(t.description).slice(0, 500),
        desc: str(t.desc).slice(0, 1000),
        formula: str(t.formula).slice(0, 1000),
        tag: str(t.tag).slice(0, 60),
        version: Math.max(1, Math.round(num(t.version, 1))),
        effectiveFrom: str(t.effectiveFrom).slice(0, 20),
        source: isObject(t.source)
          ? { mode: str(t.source.mode) || 'manual', note: str(t.source.note).slice(0, 300), updatedAt: new Date().toISOString() }
          : { mode: 'manual', note: '', updatedAt: new Date().toISOString() },
        content: str(t.content).slice(0, 2000),
        note: str(t.note).slice(0, 500),
        steps
      }
      let list = []
      try { const raw = JSON.parse(readFileSync(localTemplatesFile, 'utf8')); if (Array.isArray(raw)) list = raw.filter(isObject) } catch { list = [] }
      const at = list.findIndex((x) => str(x.name) === name)
      if (at >= 0) list[at] = Object.assign({}, list[at], clean)
      else list.push(clean)
      const tmp = localTemplatesFile + '.tmp'
      writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
      renameSync(tmp, localTemplatesFile)
      return state
    },
    deleteStandard(state, payload) {
      const id = str(payload?.id).trim()
      state.standards = state.standards.filter((x) => x.id !== id)
      return state
    },

    saveDraft(state, payload) {
      const raw = payload?.draft
      if (!isObject(raw)) throw bad('草稿内容不对')
      const id = str(raw.id).trim() || 'draft-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6)
      const holdDays = Math.max(0, Math.min(1000000, Math.round(num(raw.holdDays, 30))))
      const draft = {
        id,
        cardId: str(raw.cardId),
        datasetId: str(raw.datasetId),
        stockField: str(raw.stockField),
        stockValue: str(raw.stockValue),
        rangeMode: ['all', 'date', 'rows'].includes(str(raw.rangeMode)) ? str(raw.rangeMode) : 'all',
        dateFrom: str(raw.dateFrom),
        dateTo: str(raw.dateTo),
        rowStart: Math.max(1, Math.round(num(raw.rowStart, 1))),
        rowEnd: Math.max(1, Math.round(num(raw.rowEnd, 1000000))),
        priceField: str(raw.priceField),
        direction: str(raw.direction) === 'sell' ? 'sell' : 'buy',
        holdDays,
        holdDaysList: normalizeHoldDaysList(raw.holdDaysList, holdDays),
        entryMode: normalizeEntryMode(raw.entryMode),
        pairOpenCardId: str(raw.pairOpenCardId),
        pairCloseCardId: str(raw.pairCloseCardId),
        feeModel: normalizeFeeModel(raw.feeModel),
        slip: Number.isFinite(Number(raw.slip)) ? Number(raw.slip) : undefined,
        conditions: normalizeConditionList(raw.conditions),
        savedAt: new Date().toISOString()
      }
      state.drafts = state.drafts || []
      const index = state.drafts.findIndex((d) => d.id === id)
      if (index >= 0) state.drafts[index] = draft
      else state.drafts.push(draft)
      return state
    },
    deleteDraft(state, payload) {
      const id = str(payload?.id).trim()
      state.drafts = (state.drafts || []).filter((d) => d.id !== id)
      return state
    },
    saveCard(state, payload) {
      const rawCard = isObject(payload?.card) ? payload.card : {}
      for (const [kind, groups] of [['入场', rawCard.entryGroups], ['出场', rawCard.exitGroups]]) {
        if (!Array.isArray(groups)) continue
        for (const g of groups.filter(isObject)) {
          if (!Array.isArray(g.steps) || !g.steps.length) continue
          let hasAnchor = false
          for (let si = 0; si < g.steps.length; si += 1) {
            const s = g.steps[si]
            if (!isObject(s)) throw bad(kind + '时序情景格式不对')
            const offset = Number(s.offset)
            if (!Number.isFinite(offset) || offset < 0 || offset > CARD_SEQ_MAX_OFFSET || Math.round(offset) !== offset) {
              throw bad(kind + '时序情景的偏移要填 0~' + CARD_SEQ_MAX_OFFSET + ' 的整数')
            }
            if (si === 0 ? offset !== 0 : offset < 1) throw bad(kind + '时序情景第1根必须是锚点（偏移 0），后面的偏移至少为 1')
            if (!normalizeConditionList(s.conditions).length) throw bad(kind + '时序情景的每一根都要至少有一条完整条件')
            if (offset === 0) hasAnchor = true
          }
          if (!hasAnchor) throw bad(kind + '时序情景缺第1根（锚点，偏移 0）')
        }
      }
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
      state.backtests = (state.backtests || []).filter((r) => r.cardId !== id && r.pairOpenCardId !== id && r.pairCloseCardId !== id)
      state.drafts = (state.drafts || []).filter((d) => d.cardId !== id)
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
      if (dataset.id === 'ds-positions') throw bad(POSITIONS_LOCKED)
      dbSaveDataset(dataset)
      state.datasets = dbLoadDatasets()
      return state
    },
    deleteDataset(state, payload) {
      const id = str(payload?.id).trim()
      if (id === 'ds-positions') throw bad(POSITIONS_LOCKED)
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
      if (str(payload?.pairOpenCardId) && str(payload?.pairCloseCardId)) return runPairBacktest(state, payload)
      if (str(payload?.cardId).trim()) return runCardStrategy(state, payload)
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
      state.backtests = [run].concat(state.backtests || []).slice(0, BACKTEST_KEEP)
      state.lastBacktest = run.id
      return state
    },
    deleteBacktest(state, payload) {
      const id = str(payload?.id).trim()
      state.backtests = (state.backtests || []).filter((r) => r.id !== id)
      return state
    },
    deleteBacktestGroup(state, payload) {
      const batchId = str(payload?.batchId).trim()
      if (!batchId) throw bad('缺少回测组')
      state.backtests = (state.backtests || []).filter((r) => r.batchId !== batchId)
      return state
    },
    updateBacktest(state, payload) {
      const id = str(payload?.id).trim()
      const run = (state.backtests || []).find((r) => r.id === id)
      if (!run) throw bad('找不到这条回测记录')
      if (payload && Object.prototype.hasOwnProperty.call(payload, 'stockValue')) {
        run.stockValue = str(payload.stockValue).trim().slice(0, 60)
      }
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
        // 同一个文件反复点：复用已有表，按最新文件内容覆盖行（加工列跟着重算）
        const table = readTableFile(filePath)
        if (table.header.length === fileColsOf(existing)) {
          rebuildRowsFromTable(existing, table)
          recomputeAppliedColumns(existing)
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
    // 数据库页「选择文件导入」：浏览器选好文件后把内容（base64）发过来，
    // 服务端存进固定数据文件夹，再走和「扫描 → 导入」完全相同的建表逻辑。
    importPickedFile(state, payload) {
      const rawName = str(payload?.name).trim()
      const name = basename(rawName.replace(/\\/g, '/')).trim()
      if (!name) throw bad('缺少文件名')
      if (!/\.(csv|tsv|txt|xlsx|xlsm)$/i.test(name)) throw bad('只支持 CSV / TSV / TXT / XLSX：' + name)
      const b64 = str(payload?.data).replace(/^data:[^,]*,/, '')
      if (!b64) throw bad('没有读到文件内容：' + name)
      const buf = Buffer.from(b64, 'base64')
      if (!buf.length) throw bad('文件是空的：' + name)
      if (buf.length > 20 * 1024 * 1024) throw bad('文件太大（' + (buf.length / 1048576).toFixed(1) + 'MB，上限 20MB）：' + name)
      if (!existsSync(dataFolder)) mkdirSync(dataFolder, { recursive: true })
      // 同名文件再导一次 = 覆盖原文件（和「同步文件」一致），不产生一堆 xxx-2
      const known = dbLoadDatasets({ withRows: false }).find((d) => d.fileSource && basename(d.fileSource.path) === name)
      let target = known ? known.fileSource.path : join(dataFolder, name)
      let same = false
      try { same = existsSync(target) && readFileSync(target).equals(buf) } catch { same = false }
      if (!same) {
        try { writeFileSync(target, buf) } catch (error) { throw bad('写入数据文件夹失败：' + (error?.message || error)) }
      }
      const next = theoryActions.createFileDataset(state, { path: target, name })
      const created = (next.datasets || []).find((d) => d.fileSource && d.fileSource.path === target)
      next.lastImport = { path: target, name: created ? created.name : name, datasetId: created ? created.id : '', at: new Date().toISOString() }
      return next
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
    // 删加工列：cascade=true 时连带删掉依赖它的列
    deleteColumn(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const label = str(payload?.label).trim()
      const field = (ds.fields || []).find((f) => f.label === label)
      if (!field) throw bad('表里没有这一列：' + label)
      const steps = ds.appliedColumns || []
      const refsOf = (step) => [step.source, step.amount, step.volume, step.vwap, step.low, step.open, step.target]
        .map((x) => str(x)).filter(Boolean)
      const dependents = steps
        .filter((s) => str(s.out) !== label && refsOf(s).includes(label))
        .map((s) => str(s.out))
      const removed = [label].concat(payload?.cascade ? dependents : [])
      const removedKeys = (ds.fields || []).filter((f) => removed.includes(f.label)).map((f) => f.key)
      // 记下被删列的释义和加工参数：以后「恢复」或重新补列时，释义/调整记录不会丢
      const tomb = (ds.deletedColumns || []).filter((d) => !removed.includes(d.label))
      for (const name of removed) {
        const field = (ds.fields || []).find((f) => f.label === name)
        const step = steps.find((s) => str(s.out) === name) || null
        if (field || step) {
          tomb.push({ label: name, meta: field ? field.meta || null : null, step, at: new Date().toISOString() })
        }
      }
      ds.deletedColumns = tomb.slice(-20)
      ds.fields = (ds.fields || []).filter((f) => !removed.includes(f.label))
      for (const row of ds.rows || []) {
        for (const key of removedKeys) delete row.values[key]
      }
      ds.appliedColumns = steps.filter((s) => !removed.includes(str(s.out)))
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastColumn = { datasetId: ds.id, deleted: removed, dependents, at: new Date().toISOString() }
      return state
    },
    // 清理空列：整列都没有值的列（导入时的「列12」之类）一次性删掉
    dropEmptyColumns(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const rows = ds.rows || []
      const isEmpty = (key) => rows.every((row) => {
        const v = row.values ? row.values[key] : undefined
        return v === undefined || v === null || String(v).trim() === ''
      })
      const removed = (ds.fields || []).filter((f) => isEmpty(f.key)).map((f) => f.label)
      if (!removed.length) {
        state.lastColumn = { datasetId: ds.id, deleted: [], dependents: [], at: new Date().toISOString() }
        return state
      }
      const removedKeys = (ds.fields || []).filter((f) => removed.includes(f.label)).map((f) => f.key)
      ds.fields = (ds.fields || []).filter((f) => !removed.includes(f.label))
      for (const row of rows) {
        for (const key of removedKeys) delete row.values[key]
      }
      ds.appliedColumns = (ds.appliedColumns || []).filter((s) => !removed.includes(str(s.out)))
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastColumn = { datasetId: ds.id, deleted: removed, dependents: [], at: new Date().toISOString() }
      return state
    },
    // 改字段释义（ⓘ 弹窗），自动记一条调整记录
    saveFieldMeta(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const label = str(payload?.label).trim()
      const field = (ds.fields || []).find((f) => f.label === label)
      if (!field) throw bad('表里没有这一列：' + label)
      const meta = field.meta || { desc: '', formula: '', history: [] }
      const nextDesc = str(payload?.desc).slice(0, 300)
      const nextFormula = str(payload?.formula).slice(0, 300)
      const changes = []
      if (nextDesc !== str(meta.desc)) changes.push('释义改为：' + (nextDesc || '（空）'))
      if (nextFormula !== str(meta.formula)) changes.push('公式改为：' + (nextFormula || '（空）'))
      field.meta = {
        desc: nextDesc,
        formula: nextFormula,
        history: (Array.isArray(meta.history) ? meta.history : []).concat(
          changes.length ? [{ at: new Date().toISOString(), text: changes.join('；').slice(0, 200) }] : []
        ).slice(-20)
      }
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      return state
    },
    async parseConditions(state, payload) {
      const card = (state.cards || []).find((c) => c.id === str(payload?.cardId).trim())
      if (!card) throw bad('找不到策略卡')
      const ds = dbLoadDatasets({ withRows: false }).find((d) => d.id === str(payload?.datasetId).trim())
      if (!ds) throw bad('找不到数据集')
      const labels = (ds.fields || []).map((f) => f.label)
      const prompt = [
        '把下面这段交易条件翻译成结构化条件行。',
        '可用列（必须原样使用）：' + JSON.stringify(labels),
        '运算符只能是 > < >= <= == != 之一。',
        '只输出 JSON 数组，不要解释：',
        '[{"field":"列名","op":">","value":75}]',
        '条件文字：' + (card.ifText || '')
      ].join('\n')
      const result = await askHarnessText(ctx, prompt)
      if (!result.ok) throw bad(result.error || '模型不可用')
      const match = String(result.text || '').match(/\[[\s\S]*\]/)
      if (!match) throw bad('模型没有返回条件数组')
      let list
      try { list = JSON.parse(match[0]) } catch { throw bad('模型返回的不是合法 JSON') }
      const ops = ['>', '<', '>=', '<=', '==', '!=']
      const conditions = (Array.isArray(list) ? list : []).map((c) => ({
        field: str(c?.field).trim(),
        op: ops.includes(str(c?.op)) ? str(c.op) : '>',
        value: c?.value === undefined ? '' : String(c.value)
      })).filter((c) => labels.includes(c.field))
      if (!conditions.length) throw bad('解析出来的列都不在表里')
      state.parsedConditions = conditions
      return state
    },
    // 图表对比大盘：按日期取 该股 / 指数 的日收盘（东财日K，前复权）
    async getChartBenchmark(state, payload) {
      const stockCode = str(payload?.stockCode).replace(/\D/g, '').slice(0, 8)
      const indexCode = str(payload?.indexCode).replace(/\D/g, '').slice(0, 8) || '000300'
      const dates = (Array.isArray(payload?.dates) ? payload.dates : [])
        .map((d) => str(d).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 400)
      if (!stockCode || !dates.length) throw bad('缺少股票代码或日期')
      const INDEX_NAMES = { '000300': '沪深300', '000001': '上证指数', '399001': '深证成指', '399006': '创业板指', '000905': '中证500', '000016': '上证50' }
      const stockPrefix = /^[569]/.test(stockCode) ? 'sh' : (/^[48]/.test(stockCode) ? 'bj' : 'sz')
      const indexPrefix = indexCode.indexOf('399') === 0 ? 'sz' : 'sh'
      const fetchText = (url) => new Promise((resolve, reject) => {
        const lib = url.startsWith('http:') ? http : https
        const req = lib.get(url, {
          headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://quote.eastmoney.com/' },
          timeout: 12000
        }, (res) => {
          let data = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => { data += chunk })
          res.on('end', () => {
            if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); return }
            resolve(data)
          })
        })
        req.on('timeout', () => req.destroy(new Error('timeout')))
        req.on('error', reject)
      })
      // 腾讯日K（东财 push2his 偶发被拦，腾讯接口更稳）：row = [日期, 开, 收, 高, 低, 量]
      const fetchCloses = async (prefix, code, isIndex) => {
        const param = prefix + code + ',day,,,1000,' + (isIndex ? '' : 'qfq')
        const text = await fetchText('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + param)
        const json = JSON.parse(text)
        const node = json && json.data && json.data[prefix + code]
        const rows = (node && (node.qfqday || node.day)) || []
        const map = new Map()
        for (const row of rows) {
          if (!Array.isArray(row)) continue
          const day = str(row[0]).slice(0, 10)
          const close = Number(row[2])
          if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(close) && close > 0) map.set(day, close)
        }
        if (!map.size) throw bad('行情接口没有返回数据（' + prefix + code + '）')
        return map
      }
      const [stockMap, indexMap] = await Promise.all([
        fetchCloses(stockPrefix, stockCode, false),
        fetchCloses(indexPrefix, indexCode, true)
      ])
      if (!indexMap.size) throw bad('取不到 ' + (INDEX_NAMES[indexCode] || indexCode) + ' 的日线')
      const fill = (map) => {
        const keys = Array.from(map.keys()).sort()
        const out = []
        let p = -1
        for (const day of dates) {
          while (p + 1 < keys.length && keys[p + 1] <= day) p += 1
          const key = p >= 0 ? keys[p] : keys[0]
          out.push(key ? map.get(key) : null)
        }
        return out
      }
      state.lastBenchmark = {
        indexCode,
        indexName: INDEX_NAMES[indexCode] || indexCode,
        dates,
        stockCloses: fill(stockMap),
        indexCloses: fill(indexMap),
        at: new Date().toISOString()
      }
      return state
    },
    applyColumn(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const step = {
        op: str(payload?.op),
        source: str(payload?.source),
        amount: str(payload?.amount),
        volume: str(payload?.volume),
        unit: str(payload?.unit),
        mode: str(payload?.mode),
        days: num(payload?.days, 5),
        period: num(payload?.period, 20),
        target: str(payload?.target),
        vwap: str(payload?.vwap),
        low: str(payload?.low),
        open: str(payload?.open),
        band: num(payload?.band, 0.002),
        pierce: Math.max(0, Math.min(0.1, num(payload?.pierce, 0))),
        prior: num(payload?.prior, 3),
        rsi: str(payload?.rsi),
        trend: str(payload?.trend),
        lowBound: num(payload?.lowBound, 25),
        highBound: num(payload?.highBound, 30),
        confirm: Math.max(1, Math.min(10, Math.round(num(payload?.confirm, 2)))),
        trendMode: str(payload?.trendMode) === 'net' ? 'net' : 'each',
        out: str(payload?.out)
      }
      const added = applyRuleToDataset(ds, { logic: JSON.stringify({ steps: [step] }) })
      // 之前删过的列：把释义 / 调整记录一起恢复回来
      const tomb = (ds.deletedColumns || []).find((d) => d.label === str(step.out))
      if (tomb && tomb.meta) {
        const field = (ds.fields || []).find((f) => f.label === str(step.out))
        if (field) field.meta = normalizeFieldMeta(tomb.meta)
      }
      recordAppliedSteps(ds, [step])
      tagAppliedMeta(ds)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastRule = { datasetId: ds.id, added, at: new Date().toISOString() }
      return state
    },
    previewStandard(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const draft = normalizeStandard(isObject(payload?.standard) ? payload.standard : null)
      if (!draft) throw bad('字段草稿不对')
      if (draft.kind === 'text') {
        state.lastFieldPreview = { ok: false, at: new Date().toISOString(), datasetId: ds.id, standardName: draft.name, message: '文本字段只做说明/定义，不能按行算进表' }
        return state
      }
      const all = (state.standards || []).filter((x) => x.id !== draft.id).concat([draft])
      let mapping
      try { mapping = standardInputMapping(all, ds, draft).mapping } catch (error) {
        state.lastFieldPreview = { ok: false, at: new Date().toISOString(), datasetId: ds.id, standardName: draft.name, message: str(error && error.message ? error.message : error) }
        return state
      }
      const rows = ds.rows || []
      let computed = 0
      const counts = {}
      const samples = []
      for (const row of rows) {
        const values = {}
        for (const k of Object.keys(mapping)) values[k] = row.values[mapping[k]]
        const result = computeStandardValue(all, draft.id, values)
        const outs = (draft.outputs || []).filter((o) => result[o.key] !== undefined && result[o.key] !== '')
        if (!outs.length) continue
        computed++
        const firstVal = String(result[outs[0].key])
        counts[firstVal] = (counts[firstVal] || 0) + 1
        if (samples.length < 5) {
          const resultObj = {}
          for (const o of draft.outputs || []) resultObj[o.key] = result[o.key]
          samples.push({ date: row.date || '', result: resultObj })
        }
      }
      state.lastFieldPreview = {
        ok: true, at: new Date().toISOString(), datasetId: ds.id, standardName: draft.name,
        rows: rows.length, computed, counts, samples
      }
      return state
    },
    async aiFieldChat(state, payload) {
      const rawMsgs = Array.isArray(payload?.messages) ? payload.messages.filter(isObject) : []
      const messages = rawMsgs
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', text: str(m.text).trim().slice(0, 2000) }))
        .filter((m) => m.text)
        .slice(-20)
      if (!messages.length) throw bad('先说一句你想要什么字段')
      const datasetId = str(payload?.datasetId).trim()
      let ds = null
      try { ds = dbLoadDatasets({ withRows: false }).find((d) => d.id === datasetId) || null } catch { ds = null }
      const columns = ds ? (ds.fields || []).map((f) => f.label + '(' + f.type + ')') : []
      const stds = (state.standards || []).map((x) => ({
        id: x.id, name: x.name, kind: x.kind, tag: x.tag,
        inputs: (x.inputs || []).map((i) => ({ key: i.key, label: i.label, type: i.type, ref: i.ref || '' })),
        outputs: (x.outputs || []).map((o) => ({ key: o.key, label: o.label, type: o.type }))
      }))
      const draft = isObject(payload?.draft) ? payload.draft : null
      const prompt = [
        '你是「持仓成本台」的字段设计助手。用户想创建一个自定义字段（字段标准）。',
        '重要：现在只是想法讨论阶段，不要声称已经创建/保存/写入；用户在前端点「保存字段」才会真正保存。不要编造表里没有的列。',
        '现有字段标准引擎只支持三种：',
        '1) band 分档：一个数值输入列按阈值分 低/中/高。inputs 至少有一个非 standard 输入（如 {"key":"amp","label":"振幅","type":"number"}）；如需按行业用阈值，mode 用 industry 并在 inputs 加 {"key":"industry","label":"行业","type":"enum"}；engine: {"mode":"constant","thresholds":{"low":数字,"mid":数字}} 或 {"mode":"industry","thresholds":{"low":数字,"mid":数字},"industries":[{"name":"默认","low":数字,"mid":数字}]}；outputs 必须有 {"key":"band","label":"输出显示名","type":"enum","options":["低","中","高"]}。',
        '2) combo 组合：引用已有分档字段（inputs 的三项 key 必须分别是 volBand / turnBand / ampBand，type=standard、ref=已有分档字段 id、refOutput="band"），engine: {"combos":[{"id":1,"vol":"低|中|高","turn":"低|中|高","amp":"低|中|高","meaning":"市场含义","value":"实战价值","score":1}]}；outputs 的 key 只能是 id / meaning / value / score。',
        '3) text 文本：只能做说明/条件定义，不能按行算进表；output 写输出名，logic 写条件，content 写说明。能落成可计算列时优先用 band/combo。',
        '如果用户想要的东西现有引擎表达不了（例如任意 AND/OR 条件、脚本、技术指标），要诚实说明目前做不了，并建议最接近的可行方案，不要硬编。',
        '字段 JSON 结构：{"name":"字段名","tag":"标签","kind":"band|combo|text","inputs":[...],"outputs":[...],"engine":{...},"logic":"","content":"说明","note":""}',
        '当前表：' + (ds ? ds.name : '（未选择具体表）'),
        '当前表列：' + (columns.length ? columns.join('、') : '—'),
        '已有字段标准：' + JSON.stringify(stds),
        '上一版草稿（用户可能在改它，没有就写 无）：' + (draft ? JSON.stringify(draft) : '无'),
        '对话：',
        messages.map((m) => (m.role === 'user' ? '用户：' : '助手：') + m.text).join('\n'),
        '回复规则：信息不够就先问清楚，draft 填 null；信息够了就给出 draft 并简短说明它算什么、用哪些列、阈值。',
        '只输出 JSON：{"reply":"给用户看的中文回复","draft":null 或 {字段 JSON}}，不要 Markdown、不要多余文字。'
      ].join('\n')
      const result = await askHarnessText(ctx, prompt, { temperature: 0.2 })
      if (!result.ok) throw bad(result.error || '模型不可用')
      let parsed = null
      const match = String(result.text || '').match(/\{[\s\S]*\}/)
      if (match) { try { parsed = JSON.parse(match[0]) } catch { parsed = null } }
      const reply = parsed && typeof parsed.reply === 'string' ? parsed.reply.slice(0, 2000) : String(result.text || '').slice(0, 2000)
      let draftOut = null
      let warning = ''
      if (parsed && isObject(parsed.draft)) {
        const std = normalizeStandard(parsed.draft)
        if (!std) warning = 'AI 给的字段草稿不完整（缺少名称等）'
        else {
          const err = validateFieldDraft(state.standards, std)
          if (err) warning = err
          else { std.id = ''; draftOut = std }
        }
      }
      state.lastFieldChat = { at: new Date().toISOString(), datasetId: ds ? ds.id : '', reply, draft: draftOut, warning }
      return state
    },
    applyStandard(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const std = (state.standards || []).find((x) => x.id === str(payload?.standardId))
      if (!std) throw bad('找不到字段标准')
      if (std.kind === 'text') throw bad('文本类字段标准没有可计算的输出')
      const outputs = Array.isArray(std.outputs) ? std.outputs.filter((o) => o && str(o.key)) : []
      if (!outputs.length) throw bad('这个字段标准没有输出字段')
      const { involved, mapping } = standardInputMapping(state.standards, ds, std)
      const single = outputs.length === 1
      const steps = outputs.map((o) => ({
        op: 'standard', standardId: std.id, outputKey: o.key,
        out: single ? std.name : (std.name + '·' + (o.label || o.key)),
        outType: o.type === 'number' ? 'number' : (o.type === 'enum' ? 'enum' : 'text'),
        outOptions: Array.isArray(o.options) ? o.options : [],
        standards: involved, mapping
      }))
      const added = applyRuleToDataset(ds, { logic: JSON.stringify({ steps }) })
      recordAppliedSteps(ds, steps)
      tagAppliedMeta(ds)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastRule = { datasetId: ds.id, added, at: new Date().toISOString() }
      return state
    },
    applyRule(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const rule = (ds.rules || []).find((r) => r.id === str(payload?.id))
      if (!rule) throw bad('找不到规则')
      if (!rule.logic.trim()) throw bad('这条规则还没有可执行逻辑')
      const added = applyRuleToDataset(ds, rule)
      let steps = []
      try {
        const logic = JSON.parse(rule.logic)
        steps = Array.isArray(logic) ? logic : (Array.isArray(logic?.steps) ? logic.steps : [])
      } catch { steps = [] }
      recordAppliedSteps(ds, steps)
      tagAppliedMeta(ds)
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
    // 某条回测的完整记录（含逐笔明细）：列表里不再带 trades/sample，点「查看详情」时按需取
    getBacktest(state, payload) {
      const id = str(payload?.id).trim()
      const run = (state.backtests || []).find((r) => r.id === id)
      if (!run) throw bad('这条记录不在了')
      state.lastRunDetail = Object.assign({}, run, { summary: enrichRunSummary(run) })
      return state
    },
    // 某笔回测附近的 K 线（给「看K线」用）：返回开仓前 before 根到平仓后 after 根
    getTradeWindow(state, payload) {
      const runId = str(payload?.runId).trim()
      const run = (state.backtests || []).find((r) => r.id === runId)
      if (!run) throw bad('找不到这次回测')
      const list = Array.isArray(run.trades) && run.trades.length ? run.trades : (run.sample || [])
      if (!list.length) throw bad('这次回测没有明细')
      const index = Math.max(0, Math.min(list.length - 1, Math.round(num(payload?.index, 0))))
      const trade = list[index]
      if (!trade) throw bad('找不到这一笔')
      const ds = dbLoadDatasets().find((d) => d.id === run.datasetId)
      if (!ds) throw bad('这张数据表不在了')
      const fields = Array.isArray(ds.fields) ? ds.fields : []
      const byLabel = (re) => fields.find((f) => re.test(f.label)) || null
      const timeField = byLabel(/时间/) || byLabel(/日期/)
      const minuteField = byLabel(/分钟号/)
      const openF = byLabel(/^开盘/) || byLabel(/开盘/)
      const highF = byLabel(/最高/)
      const lowF = byLabel(/最低/)
      const closeF = byLabel(/^收盘/) || byLabel(/收盘/)
      const priceF = fields.find((f) => f.key === str(run.priceField)) || closeF
      const whenOf = (row) => tradeTimeOf(row, timeField, minuteField)
      const rows = []
      for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(ds.id)) {
        let values = {}
        try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
        rows.push({ date: row.date || '', values })
      }
      addRowOrdinals(rows)
      // 先按完整时间找，找不到再按日期找（老记录只有日期）
      const findIdx = (want, fallback) => {
        const target = str(want).trim()
        if (!target) return fallback
        for (let i = 0; i < rows.length; i++) if (whenOf(rows[i]) === target) return i
        const day = target.slice(0, 10)
        for (let i = 0; i < rows.length; i++) if (rows[i].date === day) return i
        return fallback
      }
      const entryRaw = trade.openAt || trade.at || trade.openDate || trade.date
      const entryIdx0 = findIdx(entryRaw, -1)
      if (entryIdx0 < 0) throw bad('在表里找不到这一笔的 K 线（表可能重新导入过）')
      const exitIdx0 = run.mode === 'pair' ? findIdx(trade.closeAt || trade.closeDate, entryIdx0) : entryIdx0
      const before = Math.max(0, Math.min(120, Math.round(num(payload?.before, 20))))
      const after = Math.max(0, Math.min(120, Math.round(num(payload?.after, 12))))
      const from = Math.max(0, Math.min(entryIdx0, exitIdx0) - before)
      const to = Math.min(rows.length - 1, Math.max(entryIdx0, exitIdx0) + after)
      const conds = (Array.isArray(run.entryConditions) && run.entryConditions.length ? run.entryConditions : (run.conditions || [])).filter(isObject)
      const numOf = (row, key) => {
        const n = Number(row.values[key])
        return Number.isFinite(n) ? n : null
      }
      const cmp = (left, op, right) => {
        if (op === '>') return left > right
        if (op === '<') return left < right
        if (op === '>=') return left >= right
        if (op === '<=') return left <= right
        if (op === '==') return left === right
        return left !== right
      }
      const matchBar = (row) => conds.length > 0 && conds.every((c) => {
        const left = numOf(row, c.field)
        let right
        if (c.refField) {
          const base = numOf(row, c.refField)
          const factor = Number(c.refFactor)
          right = base === null ? null : base * (Number.isFinite(factor) && factor !== 0 ? factor : 1)
        } else {
          right = Number(c.value)
        }
        if (left === null || right === null || !Number.isFinite(right)) {
          const a = String(row.values[c.field] === undefined ? '' : row.values[c.field])
          const b = c.refField ? String(row.values[c.refField] === undefined ? '' : row.values[c.refField]) : String(c.value)
          if (c.op === '==') return a === b
          if (c.op === '!=') return a !== b
          return false
        }
        return cmp(left, c.op, right)
      })
      const pick = (field, row) => {
        if (!field) return null
        const n = Number(row.values[field.key])
        return Number.isFinite(n) ? n : null
      }
      // 均价线：优先直接用表里的「均价线」列（数据库同口径）；没有就按 金额/总手 当日累计现算
      const vwapField = byLabel(/均价线/)
      const amountField = byLabel(/^金额/) || byLabel(/金额/)
      const volumeField = byLabel(/^总手/) || byLabel(/总手/) || byLabel(/^成交量/) || byLabel(/成交量/)
      let calcVwap = null
      if (!vwapField && amountField && volumeField && closeF) {
        calcVwap = new Array(rows.length).fill(null)
        let sumAmount = 0
        let sumVolume = 0
        let currentDay = null
        for (let i = 0; i < rows.length; i++) {
          const day = String(rows[i].date || '')
          if (day !== currentDay) { currentDay = day; sumAmount = 0; sumVolume = 0 }
          const amount = Number(rows[i].values[amountField.key])
          const volume = Number(rows[i].values[volumeField.key])
          if (Number.isFinite(amount)) sumAmount += amount
          if (Number.isFinite(volume)) sumVolume += volume * 100
          if (sumVolume <= 0) continue
          let value = sumAmount / sumVolume
          const close = Number(rows[i].values[closeF.key])
          if (Number.isFinite(close) && close > 0 && value > 0) {
            // 金额单位可能是元/千元/万元，用收盘价校准（和数据库均价线一致）
            if (value < close * 0.05) value *= 10000
            else if (value > close * 20) value /= 10000
          }
          calcVwap[i] = Math.round(value * 1000) / 1000
        }
      }
      const vwapOf = (row, i) => {
        if (vwapField) {
          const n = Number(row.values[vwapField.key])
          return Number.isFinite(n) ? n : null
        }
        return calcVwap ? calcVwap[i] : null
      }
      // 指标序列（整表计算后再截窗口）
      const allCloses = []
      const allDays = []
      for (let k = 0; k < rows.length; k++) {
        const c = pick(closeF, rows[k])
        allCloses.push(c === null ? pick(priceF, rows[k]) : c)
        allDays.push(String(whenOf(rows[k])).slice(0, 10))
      }
      const rsi6All = tdxRsiSeries(allCloses, 6, allDays)
      const rsi12All = tdxRsiSeries(allCloses, 12, allDays)
      const ema12 = emaSeries(allCloses, 12)
      const ema26 = emaSeries(allCloses, 26)
      const difAll = allCloses.map((_, k) => ema12[k] - ema26[k])
      const deaAll = emaSeries(difAll, 9)
      const histAll = difAll.map((v, k) => (v - deaAll[k]) * 2)
      const bars = []
      for (let i = from; i <= to; i++) {
        const row = rows[i]
        const price = pick(priceF, row)
        const c = pick(closeF, row)
        const base = c === null ? price : c
        const o = pick(openF, row)
        const h = pick(highF, row)
        const l = pick(lowF, row)
        bars.push({
          t: whenOf(row),
          o: o === null ? base : o,
          h: h === null ? base : h,
          l: l === null ? base : l,
          c: base,
          v: volumeField ? pick(volumeField, row) : null,
          rsi6: rsi6All[i] === null || rsi6All[i] === undefined ? null : Math.round(rsi6All[i] * 100) / 100,
          rsi12: rsi12All[i] === null || rsi12All[i] === undefined ? null : Math.round(rsi12All[i] * 100) / 100,
          dif: Number.isFinite(difAll[i]) ? difAll[i] : null,
          dea: Number.isFinite(deaAll[i]) ? deaAll[i] : null,
          hist: Number.isFinite(histAll[i]) ? histAll[i] : null,
          vwap: vwapOf(row, i),
          hit: matchBar(row)
        })
      }
      if (!bars.length) throw bad('这一段没有 K 线')
      state.lastWindow = {
        runId,
        index,
        entry: entryIdx0 - from,
        exit: run.mode === 'pair' ? exitIdx0 - from : -1,
        bars,
        vwapLabel: vwapField ? vwapField.label : (calcVwap ? '均价线（现算）' : ''),
        labels: {
          open: openF ? openF.label : '',
          high: highF ? highF.label : '',
          low: lowF ? lowF.label : '',
          close: closeF ? closeF.label : ''
        },
        before,
        after,
        at: new Date().toISOString()
      }
      return state
    },
    // 改某一列的加工参数（如走低根数 / 贴近度）并重算
    updateCalcParams(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      const out = str(payload?.out).trim()
      const params = isObject(payload?.params) ? payload.params : {}
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      inferAppliedSteps(ds)
      const step = (ds.appliedColumns || []).find((st) => str(st.out) === out)
      if (!step) throw bad('这列没有加工参数：' + out)
      if (params.above !== undefined) step.above = Math.max(1, Math.min(10, Math.round(num(params.above, 3))))
      if (params.band !== undefined) step.band = Math.max(0.0005, Math.min(0.05, num(params.band, 0.002)))
      if (params.pierce !== undefined) step.pierce = Math.max(0, Math.min(0.1, num(params.pierce, 0)))
      if (params.descending !== undefined) step.descending = params.descending !== false
      if (params.yang !== undefined) step.yang = params.yang !== false
      if (params.lowBound !== undefined) step.lowBound = num(params.lowBound, 25)
      if (params.highBound !== undefined) step.highBound = num(params.highBound, 30)
      if (params.confirm !== undefined) step.confirm = Math.max(1, Math.min(10, Math.round(num(params.confirm, 2))))
      if (params.trendMode !== undefined) step.trendMode = str(params.trendMode) === 'net' ? 'net' : 'each'
      const { done, errors } = recomputeAppliedColumns(ds)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastRule = { datasetId: ds.id, added: done, errors, at: new Date().toISOString() }
      return state
    },
    // 重算表里所有加工列（老表没有 appliedColumns 时会先按列名反推）
    recomputeColumns(state, payload) {
      const datasetId = str(payload?.datasetId).trim()
      if (datasetId === 'ds-positions') throw bad(POSITIONS_LOCKED)
      const ds = dbLoadDatasets().find((d) => d.id === datasetId)
      if (!ds) throw bad('找不到数据集')
      const inferred = inferAppliedSteps(ds)
      const { done, errors } = recomputeAppliedColumns(ds)
      dbSaveDataset(ds)
      state.datasets = dbLoadDatasets({ withRows: false })
      state.lastRule = { datasetId: ds.id, added: done, inferred, errors, at: new Date().toISOString() }
      return state
    },
    // 老回测记录只有日期：按 日期+成交价 反查 K 线，把 openAt/closeAt 补上（补完表格就能显示到分钟）
    backfillRunTimes(state, payload) {
      const runId = str(payload?.runId).trim()
      const run = (state.backtests || []).find((r) => r.id === runId)
      if (!run) throw bad('找不到这次回测')
      const list = Array.isArray(run.trades) && run.trades.length ? run.trades : (run.sample || [])
      if (!list.length) return state
      if (list.every((t) => t.openAt || t.at)) return state
      const ds = dbLoadDatasets().find((d) => d.id === run.datasetId)
      if (!ds) return state
      const fields = Array.isArray(ds.fields) ? ds.fields : []
      const timeField = fields.find((f) => /时间/.test(f.label)) || fields.find((f) => /日期/.test(f.label)) || null
      const minuteField = fields.find((f) => /分钟号/.test(f.label)) || null
      const closeF = fields.find((f) => /^收盘/.test(f.label)) || fields.find((f) => f.key === str(run.priceField)) || null
      if (!closeF) return state
      const rows = []
      for (const row of dbRead.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').iterate(ds.id)) {
        let values = {}
        try { values = JSON.parse(row.values_json) || {} } catch { values = {} }
        rows.push({ date: row.date || '', values })
      }
      addRowOrdinals(rows)
      const closeOf = (row) => Number(row.values[closeF.key])
      const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.0015
      let changed = 0
      for (const trade of list) {
        const openDay = str(trade.openDate || trade.openAt || trade.at).slice(0, 10)
        const closeDay = str(trade.closeDate || trade.closeAt || trade.openDate).slice(0, 10)
        const barsN = Number(trade.bars) || 0
        // 老记录：用「开仓价 + 持有根数后的平仓价」两个条件一起找，避免同一天同价位反复出现时认错
        if (!trade.openAt) {
          const openPrice = Number(trade.openPrice)
          const closePrice = Number(trade.closePrice)
          for (let i = 0; i < rows.length; i++) {
            if (rows[i].date !== openDay || !near(closeOf(rows[i]), openPrice)) continue
            const j = i + barsN
            const pairOk = run.mode !== 'pair' || (rows[j] && rows[j].date === closeDay && near(closeOf(rows[j]), closePrice))
            if (!pairOk) continue
            trade.openAt = tradeTimeOf(rows[i], timeField, minuteField)
            if (!trade.closeAt && run.mode === 'pair' && rows[j]) trade.closeAt = tradeTimeOf(rows[j], timeField, minuteField)
            changed += 1
            break
          }
        }
        // 已有开仓时间：按「开仓根 + 持有根数」直接推平仓那根
        if (!trade.closeAt && trade.openAt) {
          const idx = rows.findIndex((r) => tradeTimeOf(r, timeField, minuteField) === trade.openAt)
          const j = idx >= 0 ? idx + barsN : -1
          if (j >= 0 && rows[j]) { trade.closeAt = tradeTimeOf(rows[j], timeField, minuteField); changed += 1 }
        }
        if (!trade.at && trade.date) {
          const price = Number(trade.price)
          for (let i = 0; i < rows.length; i++) {
            if (rows[i].date === str(trade.date).slice(0, 10) && near(closeOf(rows[i]), price)) {
              trade.at = tradeTimeOf(rows[i], timeField, minuteField)
              changed += 1
              break
            }
          }
        }
      }
      if (changed) state.lastHistoryFix = { runId, changed, at: new Date().toISOString() }
      return state
    },
    syncFileDataset(state, payload) {
      const id = str(payload?.id).trim()
      const current = dbLoadDatasets().find((d) => d.id === id)
      if (!current || !current.fileSource) throw bad('这不是文件源数据集')
      if (!existsSync(current.fileSource.path)) throw bad('文件不见了：' + current.fileSource.path)
      const table = readTableFile(current.fileSource.path)
      const expectCols = fileColsOf(current)
      if (table.header.length !== expectCols) {
        throw bad('文件列数变了（原来 ' + expectCols + ' 列，现在 ' + table.header.length + ' 列），先别同步，核对一下表头')
      }
      rebuildRowsFromTable(current, table)
      // 同步会重建行，加工列按记录自动重算
      const { done, errors } = recomputeAppliedColumns(current)
      dbSaveDataset(current)
      state.datasets = dbLoadDatasets()
      state.lastSync = {
        datasetId: current.id,
        added: done,
        errors,
        at: new Date().toISOString()
      }
      return state
    },

    saveEval27(state, payload) {
      state.standards = applyEval27ToStandards(state.standards, normalizeEval27(payload?.rules))
      state.eval27 = eval27FromStandards(state.standards)
      return state
    },
    importFieldPackage(state, payload) {
      const pkg = isObject(payload?.package) ? payload.package : null
      if (!pkg) throw bad('没有要导入的字段内容')
      if (pkg.format && pkg.format !== 'dsh-positions-field-package') throw bad('这不是持仓成本台的字段分享文档')
      const standardsIn = Array.isArray(pkg.standards) ? pkg.standards.filter(isObject) : []
      const templatesIn = Array.isArray(pkg.localTemplates) ? pkg.localTemplates.filter(isObject) : []
      if (!standardsIn.length && !templatesIn.length) throw bad('文档里没有字段内容')
      const added = []
      const updated = []
      const skipped = []
      // id 不存在但同名已存在 → 复用同名那条的 id（包里引用它的字段也要跟着改 ref）
      const idRemap = {}
      for (const raw of standardsIn) {
        const std = normalizeStandard(raw)
        if (!std) continue
        if (!(state.standards || []).some((x) => x.id === std.id)) {
          const sameName = (state.standards || []).find((x) => x.name === std.name)
          if (sameName) idRemap[std.id] = sameName.id
        }
      }
      for (const raw of standardsIn) {
        const std = normalizeStandard(raw)
        if (!std) { skipped.push('字段标准'); continue }
        if (idRemap[std.id]) std.id = idRemap[std.id]
        for (const inp of std.inputs || []) if (inp.type === 'standard' && inp.ref && idRemap[inp.ref]) inp.ref = idRemap[inp.ref]
        const existed = (state.standards || []).some((x) => x.id === std.id)
        upsertStandard(state, std)
        if (existed) updated.push(std.name); else added.push(std.name)
      }
      state.eval27 = eval27FromStandards(state.standards)
      const templates = []
      if (templatesIn.length) {
        let list = []
        try { const raw = JSON.parse(readFileSync(localTemplatesFile, 'utf8')); if (Array.isArray(raw)) list = raw.filter(isObject) } catch { list = [] }
        for (const raw of templatesIn) {
          const name = str(raw.name).trim().slice(0, 60)
          const steps = Array.isArray(raw.steps) ? raw.steps.filter(isObject) : []
          if (!name || !steps.length) { skipped.push('本机模板'); continue }
          const clean = {
            name,
            description: str(raw.description).slice(0, 500),
            desc: str(raw.desc).slice(0, 1000),
            formula: str(raw.formula).slice(0, 1000),
            tag: str(raw.tag).slice(0, 60),
            version: Math.max(1, Math.round(num(raw.version, 1))),
            effectiveFrom: str(raw.effectiveFrom).slice(0, 20),
            source: isObject(raw.source)
              ? { mode: str(raw.source.mode) || 'manual', note: str(raw.source.note).slice(0, 300), updatedAt: new Date().toISOString() }
              : { mode: 'manual', note: '', updatedAt: new Date().toISOString() },
            content: str(raw.content).slice(0, 2000),
            note: str(raw.note).slice(0, 500),
            steps
          }
          const at = list.findIndex((x) => str(x.name) === name)
          if (at >= 0) list[at] = Object.assign({}, list[at], clean); else list.push(clean)
          templates.push(name)
        }
        if (templates.length) {
          const tmp = localTemplatesFile + '.tmp'
          writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
          renameSync(tmp, localTemplatesFile)
        }
      }
      state.lastFieldImport = { at: new Date().toISOString(), added, updated, templates, skipped }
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

  /* ---------------------------------------------------------------- AI 分析 */

  const aiFile = join(dataDir, 'ai.json')
  function loadAi() {
    try {
      return normalizeAiStore(JSON.parse(readFileSync(aiFile, 'utf8')))
    } catch {
      return normalizeAiStore({})
    }
  }
  function persistAi(data) {
    const tmp = aiFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    renameSync(tmp, aiFile)
  }
  let ai = loadAi()

  const aiActions = {
    moveStock(state, payload) {
      const id = str(payload?.id).trim()
      const to = Math.max(0, Math.round(num(payload?.to, 0)))
      const from = (state.stocks || []).findIndex((s) => s.id === id)
      if (from < 0) throw bad('找不到这只股票')
      const list = state.stocks.slice()
      const [item] = list.splice(from, 1)
      list.splice(Math.min(to, list.length), 0, item)
      state.stocks = list
      return state
    },
    async searchStock(state, payload) {
      const q = str(payload?.q).trim().slice(0, 32)
      if (!q) {
        state.search = { q: '', results: [], at: new Date().toISOString() }
        return state
      }
      let results = []
      try {
        results = await aiSearchStocks(q)
      } catch (error) {
        const err = new Error('搜索股票失败：' + (error?.message || error))
        err.status = 502
        throw err
      }
      state.search = { q, results, at: new Date().toISOString() }
      return state
    },

    addStock(state, payload) {
      const code = str(payload?.code).trim().slice(0, 12)
      const name = str(payload?.name).trim().slice(0, 32)
      const quoteId = str(payload?.quoteId).trim()
      const market = str(payload?.market).trim().slice(0, 20)
      if (!code || !name || !/^\d+\.[A-Za-z0-9]+$/.test(quoteId)) throw bad('先选择一只股票')
      const existing = state.stocks.find((stock) => stock.quoteId === quoteId || stock.code === code)
      if (existing) {
        existing.name = name
        if (market) existing.market = market
        return state
      }
      if (state.stocks.length >= AI_MAX_STOCKS) throw bad('最多 ' + AI_MAX_STOCKS + ' 只，先删掉一些再加')
      state.stocks.unshift({
        id: aiNowId('ai'),
        code,
        name,
        quoteId,
        market,
        createdAt: new Date().toISOString(),
        messages: []
      })
      return state
    },

    removeStock(state, payload) {
      const id = str(payload?.id).trim()
      const next = state.stocks.filter((stock) => stock.id !== id)
      if (next.length === state.stocks.length) throw bad('找不到这只股票')
      state.stocks = next
      if (state.board) {
        if (state.board.selection) {
          state.board.selection.stockIds = (state.board.selection.stockIds || []).filter((sid) => sid !== id)
        }
        if (isObject(state.board.cells)) {
          for (const key of Object.keys(state.board.cells)) {
            if (key.startsWith(id + '|')) delete state.board.cells[key]
          }
        }
      }
      return state
    },

    clearThread(state, payload) {
      const stock = state.stocks.find((item) => item.id === str(payload?.id).trim())
      if (!stock) throw bad('找不到这只股票')
      stock.messages = []
      return state
    },

    savePrompts(state, payload) {
      const source = isObject(payload?.prompts) ? payload.prompts : {}
      for (const key of Object.keys(AI_PERIODS)) {
        if (source[key] === undefined) continue
        const text = str(source[key]).trim()
        state.prompts[key] = (text || AI_PROMPT_DEFAULTS[key]).slice(0, 2000)
      }
      return state
    },

    resetPrompts(state) {
      state.prompts = Object.assign({}, AI_PROMPT_DEFAULTS)
      return state
    },

    saveOutputSections(state, payload) {
      const sections = normalizeOutputSections(payload?.sections)
      if (!Array.isArray(payload?.sections) || !payload.sections.length) throw bad('至少要留一项输出结构')
      state.outputSections = sections
      return state
    },

    resetOutputSections(state) {
      state.outputSections = AI_OUTPUT_DEFAULTS.map((s) => Object.assign({}, s))
      return state
    },

    saveBoardSelection(state, payload) {
      const valid = new Set(state.stocks.map((stock) => stock.id))
      const stockIds = []
      for (const item of Array.isArray(payload?.stockIds) ? payload.stockIds : []) {
        const id = str(item).trim()
        if (!valid.has(id) || stockIds.includes(id)) continue
        stockIds.push(id)
      }
      const periods = []
      for (const item of Array.isArray(payload?.periods) ? payload.periods : []) {
        const key = str(item).trim()
        if (!AI_PERIODS[key] || periods.includes(key)) continue
        periods.push(key)
      }
      if (!state.board) state.board = { selection: { stockIds: [], periods: [] }, cells: {} }
      state.board.selection = { stockIds, periods }
      return state
    },

    async analyzeBoardCell(state, payload) {
      const stock = state.stocks.find((item) => item.id === str(payload?.id).trim())
      if (!stock) throw bad('找不到这只股票')
      const periodKey = aiPeriodKey(payload?.period)
      const period = AI_PERIODS[periodKey]
      const force = payload?.force === true
      if (!state.board) state.board = { selection: { stockIds: [], periods: [] }, cells: {} }
      if (!isObject(state.board.cells)) state.board.cells = {}
      const key = stock.id + '|' + periodKey
      const old = state.board.cells[key]
      // 默认复用缓存：已生成的格子不重复调用模型；「全部重算」才传 force
      if (!force && old && !old.failed) return state
      try {
        const data = period.kind === 'minute'
          ? await aiTrendsData(stock)
          : await aiKlineData(stock, period)
        const analysis = period.kind === 'minute' ? aiMinuteAnalysis(data) : aiKlineAnalysis(period, data)
        const template = state.prompts[periodKey] || AI_PROMPT_DEFAULTS[periodKey]
        const result = await askHarnessText(ctx, buildAiBoardPrompt(stock, period, analysis, template), { temperature: 0.2 })
        if (!result.ok) throw new Error(result.error || '模型不可用')
        const text = String(result.text || '').trim()
        if (!text) throw new Error('模型没有返回内容')
        const parsed = parseAiBoardCell(text)
        if (!parsed.conclusion && !parsed.action && !parsed.key) throw new Error('模型没有返回关键字')
        state.board.cells[key] = {
          conclusion: parsed.conclusion,
          action: parsed.action,
          key: parsed.key,
          failed: false,
          at: new Date().toISOString(),
          snapshot: {
            asOf: analysis.snapshot.asOf,
            price: analysis.snapshot.price,
            changePct: analysis.snapshot.changePct
          }
        }
      } catch (error) {
        const message = String(error?.message || error).slice(0, 200)
        if (old && !old.failed) {
          // 重算失败时保留旧关键字，只在格子里挂一个提示
          state.board.cells[key] = Object.assign({}, old, { lastError: message })
        } else {
          state.board.cells[key] = {
            conclusion: '',
            action: '',
            key: '',
            failed: true,
            error: message,
            at: new Date().toISOString(),
            snapshot: null
          }
        }
      }
      return state
    },

    async probe(state) {
      const t0 = Date.now()
      try {
        await aiFetchJson('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.600519&klt=101&fqt=1&lmt=5&end=20500101&fields1=f1,f2,f3&fields2=f51,f53')
        state.netProbe = { ok: true, ms: Date.now() - t0, at: new Date().toISOString() }
      } catch (e) {
        state.netProbe = { ok: false, ms: Date.now() - t0, error: e.message, at: new Date().toISOString() }
      }
      return state
    },

    async analyze(state, payload) {
      const stock = state.stocks.find((item) => item.id === str(payload?.id).trim())
      if (!stock) throw bad('找不到这只股票')
      const periodKey = aiPeriodKey(payload?.period)
      const period = AI_PERIODS[periodKey]
      const extra = str(payload?.text).trim().slice(0, 1000)
      if (extra) {
        pushAiMessage(stock, {
          id: aiNowId(),
          role: 'user',
          period: '',
          text: extra,
          at: new Date().toISOString(),
          failed: false,
          snapshot: null
        })
      }
      try {
        const data = period.kind === 'minute'
          ? await aiTrendsData(stock)
          : await aiKlineData(stock, period)
        const analysis = period.kind === 'minute' ? aiMinuteAnalysis(data) : aiKlineAnalysis(period, data)
        const template = state.prompts[periodKey] || AI_PROMPT_DEFAULTS[periodKey]
        const prompt = buildAiPrompt(stock, period, analysis, template, extra, state.outputSections)
        const result = await askHarnessText(ctx, prompt, { temperature: 0.3 })
        if (!result.ok) throw new Error(result.error || '模型不可用')
        const text = String(result.text || '').trim()
        if (!text) throw new Error('模型没有返回内容')
        pushAiMessage(stock, {
          id: aiNowId(),
          role: 'assistant',
          period: periodKey,
          text,
          at: new Date().toISOString(),
          failed: false,
          snapshot: analysis.snapshot
        })
      } catch (error) {
        pushAiMessage(stock, {
          id: aiNowId(),
          role: 'assistant',
          period: periodKey,
          text: '分析失败：' + (error?.message || error),
          at: new Date().toISOString(),
          failed: true,
          snapshot: null
        })
      }
      return state
    },

    async ask(state, payload) {
      const stock = state.stocks.find((item) => item.id === str(payload?.id).trim())
      if (!stock) throw bad('找不到这只股票')
      const text = str(payload?.text).trim().slice(0, 1000)
      if (!text) throw bad('先说一句想问什么')
      const lastSnapshot = stock.messages.slice().reverse().find((message) => message.role === 'assistant' && message.snapshot)
      if (!lastSnapshot) return aiActions.analyze(state, { id: stock.id, period: 'daily', text })
      pushAiMessage(stock, {
        id: aiNowId(),
        role: 'user',
        period: '',
        text,
        at: new Date().toISOString(),
        failed: false,
        snapshot: null
      })
      const transcript = stock.messages.slice(-8)
        .map((message) => (message.role === 'user' ? '用户：' : '助手：') + message.text)
        .join('\n')
      try {
        const result = await askHarnessText(ctx, buildAiFollowPrompt(stock, lastSnapshot.snapshot, transcript, text), { temperature: 0.3 })
        if (!result.ok) throw new Error(result.error || '模型不可用')
        const answer = String(result.text || '').trim()
        if (!answer) throw new Error('模型没有返回内容')
        pushAiMessage(stock, {
          id: aiNowId(),
          role: 'assistant',
          period: '',
          text: answer,
          at: new Date().toISOString(),
          failed: false,
          snapshot: null
        })
      } catch (error) {
        pushAiMessage(stock, {
          id: aiNowId(),
          role: 'assistant',
          period: '',
          text: '回答失败：' + (error?.message || error),
          at: new Date().toISOString(),
          failed: true,
          snapshot: null
        })
      }
      return state
    }
  }

  async function aiHandler(req, res) {
    if (!sameOrigin(req)) {
      send(res, 403, { ok: false, error: '跨站请求被拒绝' })
      return
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_AI.length) || '/'
    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        send(res, 200, { ok: true, dataDir, ai })
        return
      }
      if (req.method === 'GET' && suffix === '/chart') {
        const id = str(url.searchParams.get('id')).trim()
        const stock = ai.stocks.find((item) => item.id === id)
        if (!stock) { send(res, 404, { ok: false, error: '找不到这只股票' }); return }
        const periodKey = aiPeriodKey(url.searchParams.get('period'))
        try {
          const chart = await aiChartData(stock, periodKey)
          send(res, 200, { ok: true, chart })
        } catch (error) {
          send(res, 200, { ok: false, error: error?.message || '读取K线失败' })
        }
        return
      }
      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const action = aiActions[str(body?.type)]
        if (!action) { send(res, 400, { ok: false, error: '未知操作' }); return }
        ai = await action(ai, isObject(body.payload) ? body.payload : {})
        persistAi(Object.assign({}, ai, { search: null }))
        send(res, 200, { ok: true, ai })
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      if (status >= 500) ctx.logger?.warn?.('positions: ai ' + (error?.message ?? String(error)))
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_AI, handler: aiHandler, auth: 'anonymous' }))

  async function theoryHandler(req, res) {
    if (!sameOrigin(req)) { send(res, 403, { ok: false, error: '跨站请求被拒绝' }); return }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_THEORY.length) || '/'
    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        try { syncPositionsDatasetIfChanged() } catch { /* ignore */ }
        theory.datasets = dbLoadDatasets({ withRows: false })
        theory.positionsFields = state.positionsFields || []
        theory.dataFolder = dataFolder
        theory.dbFile = dbFile
        const pubState = publicTheory(theory)
        pubState.localTemplates = loadLocalTemplates()
        send(res, 200, { ok: true, dataDir, theory: pubState })
        return
      }
      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const action = theoryActions[str(body?.type)]
        if (!action) { send(res, 400, { ok: false, error: '未知操作' }); return }
        theory = await action(theory, isObject(body.payload) ? body.payload : {})
        try { syncPositionsDatasetIfChanged() } catch { /* ignore */ }
        theory.datasets = dbLoadDatasets({ withRows: false })
        theory.positionsFields = state.positionsFields || []
        theory.eval27 = eval27FromStandards(theory.standards)
        persistTheory(Object.assign({}, theory, { datasets: [], dbInfo: null, lastQuery: null, lastScan: null, lastImport: null, lastSync: null, lastWindow: null, lastHistoryFix: null, lastBenchmark: null, lastRunDetail: null, positionsFields: [], dataFolder: '', aiDraft: null, netProbe: null, dataset: null, parsedConditions: null }))
        const pubAfter = publicTheory(theory)
        pubAfter.localTemplates = loadLocalTemplates()
        send(res, 200, { ok: true, theory: pubAfter })
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_THEORY, handler: theoryHandler, auth: 'anonymous' }))

  async function marketHandler(req, res) {
    if (!sameOrigin(req)) { send(res, 403, { ok: false, error: '跨站请求被拒绝' }); return }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const suffix = url.pathname.slice(ROUTE_MARKET.length) || '/'
    try {
      if (req.method === 'GET' && (suffix === '/state' || suffix === '/')) {
        send(res, 200, { ok: true, market: marketEnvBundle(marketConfig) })
        return
      }
      if (req.method === 'POST' && suffix === '/action') {
        const body = await readJson(req)
        const action = marketActions[str(body && body.type)]
        if (!action) { send(res, 400, { ok: false, error: '未知操作' }); return }
        const result = await action(isObject(body && body.payload) ? body.payload : {})
        send(res, 200, Object.assign({ ok: true }, result))
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const status = typeof error?.status === 'number' ? error.status : 500
      if (status >= 500) ctx.logger?.warn?.('positions: market ' + (error?.message ?? String(error)))
      send(res, status, { ok: false, error: error?.message ?? 'internal error' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_MARKET, handler: marketHandler, auth: 'anonymous' }))

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE, handler, auth: 'anonymous' }))
  ctx.logger?.info?.(`positions: data dir ${dataDir}`)
}
