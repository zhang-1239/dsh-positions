/**
 * 大盘环境引擎 · 纯函数（0.51.0）
 *
 * 不读写磁盘、不发请求，index.js 与测试共用：
 *   - 默认配置 / normalizeMarketConfig / configHash
 *   - evaluateMarketEnv（单日档位）
 *   - buildEnvHistory（历史逐日，只用当天及以前的数据）
 *   - resolveFilter / marketAllowsEntry（全局 + 每卡过滤）
 *   - marketEnvForEntry（入场日取严格早于入场日的最后一个已完成日线环境）
 *
 * 注意：这里不依赖 index.js，避免循环引用。
 */
import { createHash } from 'node:crypto'

export const MARKET_VERSION = 'market-v1'
export const LEVELS_ALL = [3, 2, 1, 0]
export const LEVEL_KEYS = ['main', 'aux', 'ref']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v) => (typeof v === 'string' ? v : '')
const round = (v, digits = 4) => (Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null)

export const DEFAULT_BENCHMARKS = [
  { id: 'sz399001', name: '深证成指', code: '399001', market: 'SZ', secid: '0.399001', tencent: 'sz399001', role: 'main', enabled: true, datasetId: 'ds-market-399001' },
  { id: 'sh000300', name: '沪深300', code: '000300', market: 'SH', secid: '1.000300', tencent: 'sh000300', role: 'aux', enabled: true, datasetId: 'ds-market-000300' },
  { id: 'sh000852', name: '中证1000', code: '000852', market: 'SH', secid: '1.000852', tencent: 'sh000852', role: 'ref', enabled: true, datasetId: 'ds-market-000852' },
  { id: 'sh000001', name: '上证指数', code: '000001', market: 'SH', secid: '1.000001', tencent: 'sh000001', role: 'ref', enabled: false, datasetId: 'ds-market-000001' },
  { id: 'sz399006', name: '创业板指', code: '399006', market: 'SZ', secid: '0.399006', tencent: 'sz399006', role: 'ref', enabled: false, datasetId: 'ds-market-399006' },
  { id: 'sh000688', name: '科创50', code: '000688', market: 'SH', secid: '1.000688', tencent: 'sh000688', role: 'ref', enabled: false, datasetId: 'ds-market-000688' },
  { id: 'sh000905', name: '中证500', code: '000905', market: 'SH', secid: '1.000905', tencent: 'sh000905', role: 'ref', enabled: false, datasetId: 'ds-market-000905' }
]

export const DEFAULT_LEVELS = {
  3: { name: '进攻', positionCap: 1 },
  2: { name: '正常', positionCap: 0.6 },
  1: { name: '轻仓', positionCap: 0.25 },
  0: { name: '禁止做多', positionCap: 0 }
}

export function defaultMarketConfig() {
  return {
    version: MARKET_VERSION,
    updatedAt: '',
    benchmarks: DEFAULT_BENCHMARKS.map((b) => Object.assign({}, b)),
    rules: {
      maShort: 20,
      maLong: 60,
      slopeLookback: 5,
      crash: { enabled: true, dayDropPct: -2.5, ret5Pct: -5 },
      auxWeak: { enabled: true },
      overheat: { enabled: true, ret20Pct: 10, ma20BiasPct: 8 },
      intraday: { enabled: false, dropPct: -1 }
    },
    levels: {
      3: { name: '进攻', positionCap: 1 },
      2: { name: '正常', positionCap: 0.6 },
      1: { name: '轻仓', positionCap: 0.25 },
      0: { name: '禁止做多', positionCap: 0 }
    },
    globalFilter: { enabled: false, levels: [3, 2] }
  }
}

function pickBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function pickNum(value, min, max, fallback, label, warn) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || n < min || n > max) {
    warn(label + ' 不在合理范围（' + min + ' ~ ' + max + '），已回退默认 ' + fallback)
    return fallback
  }
  return n
}

function pickInt(value, min, max, fallback, label, warn) {
  const n = pickNum(value, min, max, fallback, label, warn)
  return Math.round(n)
}

export function normalizeLevelList(raw, fallback = [3, 2], warn = () => {}) {
  const fallbackList = Array.isArray(fallback) ? fallback.filter((n) => Number.isInteger(n) && n >= 0 && n <= 3) : [3, 2]
  if (!Array.isArray(raw)) return fallbackList.slice()
  const seen = new Set()
  const out = []
  for (const item of raw) {
    const n = Number(item)
    if (!Number.isInteger(n) || n < 0 || n > 3) { warn('档位 ' + String(item) + ' 不合法（只能是 0~3），已忽略'); continue }
    if (seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  if (!out.length && raw.length) {
    warn('允许档位全部不合法，已回退默认 ' + fallbackList.join('/'))
    return fallbackList.slice()
  }
  return out.sort((a, b) => b - a)
}

/**
 * 归一化大盘配置：缺省补默认；主基准唯一；档位只允许 0~3；非法值回退默认并写 warning。
 * @param {any} raw 原始配置
 * @param {string[]} [warnings] 传入数组以收集 warning
 */
export function normalizeMarketConfig(raw, warnings = []) {
  const warn = (msg) => { if (Array.isArray(warnings)) warnings.push(msg) }
  const def = defaultMarketConfig()
  if (raw !== undefined && raw !== null && !isObj(raw)) warn('配置不是对象，已使用默认值')
  const src = isObj(raw) ? raw : {}

  // ---------- 基准 ----------
  let rawBench = src.benchmarks
  if (!Array.isArray(rawBench)) {
    if (rawBench !== undefined) warn('benchmarks 不是数组，已使用默认基准')
    rawBench = def.benchmarks
  }
  const benches = []
  const seenIds = new Set()
  for (const item of rawBench) {
    if (!isObj(item)) { warn('有一条基准格式不对，已忽略'); continue }
    const code = String(item.code || '').replace(/\D/g, '').slice(0, 10)
    const name = text(item.name).trim().slice(0, 30)
    if (!name && !code) { warn('有一条基准缺少名称和代码，已忽略'); continue }
    let market = String(item.market || '').toUpperCase()
    if (market !== 'SH' && market !== 'SZ') {
      // 指数代码 399xxx 在深市、000xxx 在沪市；这里只做兜底，预置基准都显式存了 market/secid
      market = /^399/.test(code) ? 'SZ' : (/^[569]/.test(code) ? 'SH' : (/^[0123]/.test(code) ? 'SZ' : 'SH'))
    }
    let id = text(item.id).trim().slice(0, 40) || ((market === 'SZ' ? 'sz' : 'sh') + (code || ('custom' + (benches.length + 1))))
    while (seenIds.has(id)) id = id + '-' + (benches.length + 1)
    seenIds.add(id)
    const tencent = text(item.tencent).trim().slice(0, 20) || ((market === 'SZ' ? 'sz' : 'sh') + code)
    const secid = text(item.secid).trim().slice(0, 20) || ((market === 'SZ' ? '0.' : '1.') + code)
    const datasetId = text(item.datasetId).trim().slice(0, 80) || ('ds-market-' + (code || id))
    const role = LEVEL_KEYS.includes(item.role) ? item.role : 'ref'
    const enabled = item.enabled === undefined ? true : item.enabled !== false
    benches.push({ id, name: name || code, code, market, secid, tencent, role, enabled, datasetId })
  }
  // 主基准唯一：没有主基准就取第一条启用的；多条 main 只保留第一条，其余降为 aux
  let mainIdx = benches.findIndex((b) => b.role === 'main')
  if (mainIdx < 0) {
    const enabledIdx = benches.findIndex((b) => b.enabled)
    if (enabledIdx >= 0) {
      benches[enabledIdx].role = 'main'
      mainIdx = enabledIdx
      warn('没有主基准，已把第一条启用的基准「' + benches[enabledIdx].name + '」设为主基准')
    }
  }
  for (let i = 0; i < benches.length; i++) {
    if (i !== mainIdx && benches[i].role === 'main') {
      benches[i].role = 'aux'
      warn('主基准只能有一个，「' + benches[i].name + '」已改为辅基准')
    }
  }

  // ---------- 规则 ----------
  const r = isObj(src.rules) ? src.rules : {}
  let maShort = pickInt(r.maShort, 2, 250, def.rules.maShort, '均线短周期', warn)
  let maLong = pickInt(r.maLong, 3, 500, def.rules.maLong, '均线长周期', warn)
  if (maLong <= maShort) {
    warn('均线长周期必须大于短周期（' + maLong + ' ≤ ' + maShort + '），已回退默认 20/60')
    maShort = def.rules.maShort
    maLong = def.rules.maLong
  }
  const slopeLookback = pickInt(r.slopeLookback, 1, 120, def.rules.slopeLookback, '斜率回看', warn)
  const rc = isObj(r.crash) ? r.crash : {}
  const ra = isObj(r.auxWeak) ? r.auxWeak : {}
  const ro = isObj(r.overheat) ? r.overheat : {}
  const ri = isObj(r.intraday) ? r.intraday : {}
  const rules = {
    maShort,
    maLong,
    slopeLookback,
    crash: {
      enabled: pickBool(rc.enabled, def.rules.crash.enabled),
      dayDropPct: pickNum(rc.dayDropPct, -30, 0, def.rules.crash.dayDropPct, '急跌：单日跌幅阈值', warn),
      ret5Pct: pickNum(rc.ret5Pct, -60, 0, def.rules.crash.ret5Pct, '急跌：5 日累计阈值', warn)
    },
    auxWeak: { enabled: pickBool(ra.enabled, def.rules.auxWeak.enabled) },
    overheat: {
      enabled: pickBool(ro.enabled, def.rules.overheat.enabled),
      ret20Pct: pickNum(ro.ret20Pct, 0, 200, def.rules.overheat.ret20Pct, '过热：20 日涨幅阈值', warn),
      ma20BiasPct: pickNum(ro.ma20BiasPct, 0, 200, def.rules.overheat.ma20BiasPct, '过热：偏离 MA20 阈值', warn)
    },
    intraday: {
      enabled: pickBool(ri.enabled, def.rules.intraday.enabled),
      dropPct: pickNum(ri.dropPct, -30, 0, def.rules.intraday.dropPct, '分时确认：当日跌幅阈值', warn)
    }
  }

  // ---------- 档位 ----------
  const levels = {}
  for (const lv of [0, 1, 2, 3]) {
    const srcLv = isObj(src.levels) && isObj(src.levels[lv]) ? src.levels[lv] : {}
    levels[lv] = {
      name: text(srcLv.name).trim().slice(0, 12) || def.levels[lv].name,
      positionCap: pickNum(srcLv.positionCap, 0, 1, def.levels[lv].positionCap, 'L' + lv + ' 仓位上限', warn)
    }
  }

  // ---------- 全局过滤 ----------
  const gf = isObj(src.globalFilter) ? src.globalFilter : {}
  const globalFilter = {
    enabled: pickBool(gf.enabled, def.globalFilter.enabled),
    levels: normalizeLevelList(gf.levels, def.globalFilter.levels, warn)
  }
  if (globalFilter.enabled && !globalFilter.levels.length) warn('全局过滤已启用但允许档位为空：所有入场都会被拦下')

  return {
    version: MARKET_VERSION,
    updatedAt: text(src.updatedAt),
    benchmarks: benches,
    rules,
    levels,
    globalFilter
  }
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (isObj(value)) {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (key === 'updatedAt' || key === 'warnings') continue
      out[key] = stableValue(value[key])
    }
    return out
  }
  return value
}

/** 配置内容稳定指纹（不含 updatedAt），回测 run 里存这个值 */
export function configHash(config) {
  const normalized = normalizeMarketConfig(config || {})
  return createHash('sha256').update(JSON.stringify(stableValue(normalized))).digest('hex').slice(0, 16)
}

/* ------------------------------------------------------------------ 日线 */

function normalizeBars(bars) {
  const list = (Array.isArray(bars) ? bars : []).map((b) => ({
    date: String(b && b.date || '').slice(0, 10),
    open: Number(b && b.open),
    high: Number(b && b.high),
    low: Number(b && b.low),
    close: Number(b && b.close),
    volume: Number(b && b.volume),
    amount: Number(b && b.amount),
    changePct: Number(b && b.changePct)
  })).filter((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.date) && Number.isFinite(b.close) && b.close > 0)
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const map = new Map()
  for (const b of list) map.set(b.date, b)
  return Array.from(map.values())
}

const fmt = (v, digits = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(digits) : '—')
const pctText = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : (Number(v) >= 0 ? '+' : '') + Number(v).toFixed(2) + '%')

function smaAt(bars, period, index) {
  if (period <= 0 || index - period + 1 < 0 || index >= bars.length) return null
  let sum = 0
  for (let i = index - period + 1; i <= index; i++) sum += bars[i].close
  return sum / period
}

function lastIndexAtOrBefore(bars, asOf) {
  if (!bars.length) return -1
  if (!asOf) return bars.length - 1
  let idx = -1
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].date <= asOf) idx = i
    else break
  }
  return idx
}

function levelOfScore(score) {
  return score === 4 ? 3 : score === 3 ? 2 : score === 2 ? 1 : 0
}

function levelText(level, config) {
  const lv = config.levels[level] || config.levels[String(level)] || { name: '', positionCap: 0 }
  return 'L' + level + ' ' + lv.name
}

function auxWeakState(auxBars, asOf, short, long, look) {
  const idx = lastIndexAtOrBefore(auxBars, asOf)
  if (idx < 0) return { hit: false, detail: '辅基准没有数据', insufficient: true }
  const need = Math.max(long, short + look)
  if (idx + 1 < need) return { hit: false, detail: '辅基准数据不足（只有 ' + (idx + 1) + ' 根，需要 ' + need + ' 根）', insufficient: true }
  const close = auxBars[idx].close
  const maShort = smaAt(auxBars, short, idx)
  const maShortPrev = smaAt(auxBars, short, idx - look)
  const maLong = smaAt(auxBars, long, idx)
  if (maShort === null || maShortPrev === null || maLong === null) return { hit: false, detail: '辅基准数据不足', insufficient: true }
  const hit = close < maLong && maShort < maShortPrev
  const detail = '收盘 ' + fmt(close) + (close < maLong ? ' < ' : ' ≥ ') + 'MA' + long + ' ' + fmt(maLong)
    + '，MA' + short + ' ' + fmt(maShort) + (maShort < maShortPrev ? ' < ' : ' ≥ ') + look + ' 日前 ' + fmt(maShortPrev)
  return { hit, detail, insufficient: false }
}

/**
 * 评估某一天的大盘环境（只用截至该日收盘的数据）。
 * @param {Array|{main:Array, aux?:Array}} input 主基准日线，或 {main, aux}
 * @param {string} asOfDate YYYY-MM-DD（空=最后一根）
 * @param {object} cfg 配置（会先归一化）
 * @param {{auxBars?:Array}} [extras] 当 input 是数组时可从 extras.auxBars 传辅基准
 */
export function evaluateMarketEnv(input, asOfDate, cfg, extras = {}) {
  const config = normalizeMarketConfig(cfg || {})
  const hash = configHash(config)
  const mainBars = normalizeBars(Array.isArray(input) ? input : (input && input.main))
  const auxBars = normalizeBars(Array.isArray(input) ? (extras.auxBars || extras.aux) : (input && input.aux))
  const asked = /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate || '').slice(0, 10)) ? String(asOfDate).slice(0, 10) : ''
  const rules = config.rules
  const short = rules.maShort
  const long = rules.maLong
  const look = rules.slopeLookback
  const need = Math.max(long, short + look, 21, 6)
  const idx = lastIndexAtOrBefore(mainBars, asked)
  const usedDate = idx >= 0 ? mainBars[idx].date : (asked || '')

  let baseInfo = { close: null, changePct: null }
  if (idx >= 0) {
    let chg = Number.isFinite(mainBars[idx].changePct) ? mainBars[idx].changePct : null
    if (chg === null && idx > 0 && mainBars[idx - 1].close > 0) chg = (mainBars[idx].close / mainBars[idx - 1].close - 1) * 100
    baseInfo = { close: round(mainBars[idx].close), changePct: round(chg) }
  }
  const baseOut = {
    asOf: usedDate,
    generatedAt: new Date().toISOString(),
    version: MARKET_VERSION,
    configHash: hash,
    close: baseInfo.close,
    changePct: baseInfo.changePct
  }

  if (idx < 0 || idx + 1 < need) {
    const have = idx + 1
    return Object.assign(baseOut, {
      level: null,
      levelCode: null,
      levelName: '数据不足',
      positionCap: 0,
      baseLevel: null,
      score: null,
      checks: [],
      modifiers: [],
      tags: ['数据不足'],
      reasons: ['数据不足：主基准截至 ' + (usedDate || '—') + ' 只有 ' + Math.max(0, have) + ' 根日线（至少需要 ' + need + ' 根）']
    })
  }

  const close = mainBars[idx].close
  const maShort = smaAt(mainBars, short, idx)
  const maLong = smaAt(mainBars, long, idx)
  const maShortPrev = smaAt(mainBars, short, idx - look)

  const A = close > maShort
  const B = close > maLong
  const C = maShort > maLong
  const D = maShortPrev !== null && maShort > maShortPrev
  const score = (A ? 1 : 0) + (B ? 1 : 0) + (C ? 1 : 0) + (D ? 1 : 0)
  const baseLevel = levelOfScore(score)

  const checks = [
    { key: 'closeAboveMa20', label: '收盘 > MA' + short, pass: A, actual: round(close), target: round(maShort) },
    { key: 'closeAboveMa60', label: '收盘 > MA' + long, pass: B, actual: round(close), target: round(maLong) },
    { key: 'ma20AboveMa60', label: 'MA' + short + ' > MA' + long, pass: C, actual: round(maShort), target: round(maLong) },
    { key: 'ma20Rising', label: 'MA' + short + ' 向上', pass: D, actual: round(maShort), target: round(maShortPrev) }
  ]

  const reasons = [
    '收盘 ' + fmt(close) + (A ? ' 高于 ' : ' 不高于 ') + 'MA' + short + ' ' + fmt(maShort) + '（' + (A ? '+1' : '0') + '）',
    '收盘 ' + fmt(close) + (B ? ' 高于 ' : ' 不高于 ') + 'MA' + long + ' ' + fmt(maLong) + '（' + (B ? '+1' : '0') + '）',
    'MA' + short + ' ' + fmt(maShort) + (C ? ' 高于 ' : ' 不高于 ') + 'MA' + long + ' ' + fmt(maLong) + '（' + (C ? '+1' : '0') + '）',
    'MA' + short + ' ' + fmt(maShort) + (D ? ' 高于 ' : ' 不高于 ') + look + ' 日前 ' + fmt(maShortPrev) + '（' + (D ? '+1' : '0') + '）',
    '基础分 ' + score + '/4 → ' + levelText(baseLevel, config)
  ]

  let level = baseLevel
  const modifiers = []
  const has = (v) => v !== null && v !== undefined && Number.isFinite(Number(v))

  // M2 急跌保护：命中直接 L0
  const changePct = baseInfo.changePct
  const ret5 = idx >= 5 && mainBars[idx - 5].close > 0 ? (close / mainBars[idx - 5].close - 1) * 100 : null
  const crashOn = rules.crash.enabled
  const crashHit = crashOn && ((has(changePct) && changePct <= rules.crash.dayDropPct + 1e-9)
    || (has(ret5) && ret5 <= rules.crash.ret5Pct + 1e-9))
  let before = level
  if (crashHit) level = 0
  modifiers.push({
    key: 'crashGuard', label: '急跌保护', enabled: crashOn, hit: crashHit, delta: level - before,
    detail: crashOn
      ? '单日 ' + pctText(changePct) + '（阈值 ' + rules.crash.dayDropPct + '%），5 日累计 ' + pctText(ret5) + '（阈值 ' + rules.crash.ret5Pct + '%）'
      : '已关闭'
  })
  if (crashHit) {
    reasons.push('急跌保护命中：单日 ' + pctText(changePct) + ' 或 5 日累计 ' + pctText(ret5)
      + ' 触及阈值（' + rules.crash.dayDropPct + '% / ' + rules.crash.ret5Pct + '%）→ 直接 L0')
  }

  // M1 辅基准走弱：-1
  const auxOn = rules.auxWeak.enabled
  const auxState = auxOn ? auxWeakState(auxBars, usedDate, short, long, look) : { hit: false, detail: '已关闭', insufficient: false }
  before = level
  if (auxOn && auxState.hit) level = Math.max(0, level - 1)
  modifiers.push({
    key: 'auxWeak', label: '辅基准走弱', enabled: auxOn, hit: auxOn && auxState.hit, delta: level - before,
    detail: auxState.detail + (auxOn && auxState.insufficient ? '（不参与修正）' : '')
  })
  if (auxOn && auxState.hit) reasons.push('辅基准走弱：' + auxState.detail + ' → 降 1 档')
  if (auxOn && auxState.insufficient) reasons.push('辅基准走弱修正未参与：' + auxState.detail)

  // M3 过热保护：-1
  const overOn = rules.overheat.enabled
  const ret20 = idx >= 20 && mainBars[idx - 20].close > 0 ? (close / mainBars[idx - 20].close - 1) * 100 : null
  const bias = (close / maShort - 1) * 100
  const ret20Hit = has(ret20) && ret20 >= rules.overheat.ret20Pct - 1e-9
  const biasHit = bias >= rules.overheat.ma20BiasPct - 1e-9
  const overHit = overOn && (ret20Hit || biasHit)
  before = level
  if (overHit) level = Math.max(0, level - 1)
  const overDetail = overOn
    ? '20 日涨幅 ' + pctText(ret20) + '（阈值 ' + rules.overheat.ret20Pct + '%），收盘/MA' + short + '−1 ' + pctText(bias)
      + '（阈值 ' + rules.overheat.ma20BiasPct + '%）'
    : '已关闭'
  modifiers.push({ key: 'overheat', label: '过热保护', enabled: overOn, hit: overHit, delta: level - before, detail: overDetail })
  if (overHit) {
    const parts = []
    if (ret20Hit) parts.push('20 日涨幅 ' + pctText(ret20) + ' ≥ ' + rules.overheat.ret20Pct + '%')
    if (biasHit) parts.push('收盘/MA' + short + '−1 ' + pctText(bias) + ' ≥ ' + rules.overheat.ma20BiasPct + '%')
    reasons.push('过热保护命中：' + parts.join('；') + ' → 降 1 档')
  }

  // M4 分时确认（0.54.0 才做）：这里只展示开关状态，不参与日线档位
  const intradayOn = rules.intraday.enabled
  modifiers.push({
    key: 'intradayWeak', label: '分时确认', enabled: intradayOn, hit: false, delta: 0,
    detail: intradayOn ? '分时确认在 0.54.0 才接入，本版日线环境不使用' : '已关闭'
  })

  // 标签（只展示，不改档位）
  const tags = []
  if (A && B && C && D) tags.push('多头排列')
  else if (B && C && !A) tags.push('上升回调')
  else if (A && !B && !C) tags.push('下跌反弹')
  else if (!A && !B && !C) tags.push('空头排列')
  else tags.push('震荡')
  if (idx >= 19) {
    let v5 = 0; let v20 = 0; let ok = true
    for (let i = idx - 19; i <= idx; i++) {
      const v = Number(mainBars[i].volume)
      if (!Number.isFinite(v) || v <= 0) { ok = false; break }
      v20 += v
      if (i > idx - 5) v5 += v
    }
    if (ok && v20 > 0) {
      const ratio = (v5 / 5) / (v20 / 20)
      if (ratio >= 1.2) tags.push('放量')
      else if (ratio <= 0.8) tags.push('缩量')
    }
  }

  const lvInfo = config.levels[level] || config.levels[String(level)] || { name: '', positionCap: 0 }
  reasons.push('最终 ' + levelText(level, config) + '（仓位上限 ' + Math.round(Number(lvInfo.positionCap || 0) * 100) + '%）')

  return Object.assign(baseOut, {
    level,
    levelCode: 'L' + level,
    levelName: lvInfo.name,
    positionCap: Number(lvInfo.positionCap) || 0,
    baseLevel,
    score,
    checks,
    modifiers,
    tags,
    reasons
  })
}

/**
 * 历史逐日环境：对主基准每根日线（从数据足够那天起）算一次，只用截至当天的数据。
 * @returns {Array} 每项为 evaluateMarketEnv 的结果（额外带 date 字段）
 */
export function buildEnvHistory(input, cfg, options = {}) {
  const config = normalizeMarketConfig(cfg || {})
  const main = normalizeBars(Array.isArray(input) ? input : (input && input.main))
  const aux = Array.isArray(input) ? (options.auxBars || options.aux) : (input && input.aux)
  const need = Math.max(config.rules.maLong, config.rules.maShort + config.rules.slopeLookback, 21, 6)
  const limit = Math.max(1, Math.round(Number(options.limit) || 100000))
  const out = []
  for (let i = need - 1; i < main.length; i++) {
    const env = evaluateMarketEnv({ main, aux }, main[i].date, config)
    out.push(Object.assign({ date: env.asOf }, env))
  }
  return out.length > limit ? out.slice(out.length - limit) : out
}

/* ------------------------------------------------------------------ 过滤 */

/**
 * 解析一张卡实际生效的大盘过滤。
 * @param {{mode?:'inherit'|'off'|'only', levels?:number[]}} cardFilter
 * @param {{enabled?:boolean, levels?:number[]}} globalFilter
 * @returns {{active:boolean, levels:number[], mode:string, source:'global'|'card'|'off'}}
 */
export function resolveFilter(cardFilter, globalFilter) {
  const cf = isObj(cardFilter) ? cardFilter : {}
  const gf = isObj(globalFilter) ? globalFilter : {}
  const mode = cf.mode === 'off' || cf.mode === 'only' ? cf.mode : 'inherit'
  if (mode === 'off') return { active: false, levels: LEVELS_ALL.slice(), mode: 'off', source: 'off' }
  if (mode === 'only') {
    const levels = normalizeLevelList(Array.isArray(cf.levels) ? cf.levels : [3, 2], [3, 2])
    return { active: true, levels, mode: 'only', source: 'card' }
  }
  if (gf.enabled === true) {
    const levels = normalizeLevelList(Array.isArray(gf.levels) ? gf.levels : [3, 2], [3, 2])
    return { active: true, levels, mode: 'inherit', source: 'global' }
  }
  return { active: false, levels: LEVELS_ALL.slice(), mode: 'inherit', source: 'off' }
}

/** 环境是否允许开多：未启用过滤 → 放行；启用后当天 level=null → 不放行（fail-closed） */
export function marketAllowsEntry(env, filter) {
  const f = isObj(filter) ? filter : {}
  if (!f.active) return true
  const level = env && env.level
  if (level === null || level === undefined || !Number.isFinite(Number(level))) return false
  const levels = Array.isArray(f.levels) ? f.levels : []
  return levels.includes(Number(level))
}

/**
 * 入场日对应的环境：只取日期严格早于入场日的最后一个已完成日线环境。
 * 入场日期可以是 "2026-12-31" 或 "2026-12-31 14:30"。
 * @param {Map|Array|Object} envMap 日期 → env
 * @param {string} entryDate
 */
export function marketEnvForEntry(envMap, entryDate) {
  const day = String(entryDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !envMap) return null
  let bestDate = ''
  let best = null
  const put = (date, env) => {
    const d = String(date || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d >= day) return
    if (!bestDate || d > bestDate) { bestDate = d; best = env || null }
  }
  if (envMap instanceof Map) {
    for (const [date, env] of envMap.entries()) put((env && (env.asOf || env.date)) || date, env)
  } else if (Array.isArray(envMap)) {
    for (const env of envMap) { if (env) put(env.asOf || env.date, env) }
  } else if (isObj(envMap)) {
    for (const date of Object.keys(envMap)) put(date, envMap[date])
  }
  return best
}
