import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const start = s.indexOf('function tdxRsiSeries(closes, period, dayKeys) {')
const end = s.indexOf('function emaSeries(values, period) {')
if (start < 0 || end < 0) throw new Error('tdxRsiSeries not found')

const fn = `function tdxRsiSeries(closes, period, dayKeys) {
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

`

s = s.slice(0, start) + fn + s.slice(end)
writeFileSync(p, s, 'utf8')
console.log('tdxRsiSeries rewritten to per-day zero-seed')
