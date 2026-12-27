import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 新增 RSI 系列（东财/通达信口径：SMA 递推 + 分时跨日跳过隔夜跳空）
const anchor = "function aiSma(values, period) {"
if (!s.includes(anchor)) throw new Error('aiSma anchor missing')

const helper = `function tdxRsiSeries(closes, period, dayKeys) {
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
  let g = null
  let l = null
  let prevDay = dayKeys ? String(dayKeys[0] || '') : ''
  for (let i = 1; i < n; i++) {
    const cur = closes[i]
    const prev = closes[i - 1]
    const day = dayKeys ? String(dayKeys[i] || '') : ''
    if (hasIntraday && day && prevDay && day !== prevDay) {
      // 分时跨日：不计隔夜跳空，沿用上一根的 RSI 状态
      prevDay = day
      out[i] = g === null ? null : (g + l === 0 ? 50 : 100 * g / (g + l))
      continue
    }
    prevDay = day || prevDay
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

` + anchor

s = s.replace(anchor, helper)

// 2) 加工列 RSI 改用新口径
const oldOp = `      } else if (op === 'rsi') {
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
      } else if (op === 'lowest') {`

if (!s.includes(oldOp)) throw new Error('rsi op block not found')

const newOp = `      } else if (op === 'rsi') {
        const outField = ensureCalcField(dataset, str(step.out) || 'RSI', '')
        const period = Math.max(2, Math.min(100, Math.round(num(step.period, 14))))
        const closes = rows.map((row) => numOf(row, step.source))
        const dayKeys = rows.map((row) => dateOf(row))
        const series = tdxRsiSeries(closes, period, dayKeys)
        for (let i = 0; i < rows.length; i++) {
          rows[i].values[outField] = series[i] === null ? undefined : Math.round(series[i] * 100) / 100
        }
        added.push(str(step.out) || 'RSI')
      } else if (op === 'lowest') {`

s = s.replace(oldOp, newOp)

// 3) K 线窗口 bar 带 成交量 / RSI / MACD
const oldBars = `      const bars = []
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
          vwap: vwapOf(row, i),
          hit: matchBar(row)
        })
      }`

if (!s.includes(oldBars)) throw new Error('bars builder not found')

const newBars = `      // 指标序列（整表计算后再截窗口）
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
      }`

s = s.replace(oldBars, newBars)

writeFileSync(p, s, 'utf8')
console.log('server RSI + window indicators patched')
