import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: v[keyOf('时间')] || r.date, c: Number(v[keyOf('收盘')]), v: Number(v[keyOf('总手')]) } })
console.log('total bars', bars.length, 'first', bars[0].t, 'last', bars[bars.length - 1].t)

const targetIdx = bars.findIndex((b) => String(b.t).includes('2026-11-20 09:35'))
console.log('target idx', targetIdx, bars[targetIdx] && bars[targetIdx].t)
for (let k = targetIdx - 6; k <= targetIdx + 1; k++) console.log(k, bars[k] && bars[k].t, bars[k] && bars[k].c)

function rsiWilder(closes, period) {
  let avgGain = 0, avgLoss = 0
  const out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const diff = closes[i] - closes[i - 1]
    const gain = Math.max(diff, 0), loss = Math.max(-diff, 0)
    if (i <= period) {
      avgGain += gain / period
      avgLoss += loss / period
      out.push(i < period ? null : (avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)))
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period
      avgLoss = (avgLoss * (period - 1) + loss) / period
      out.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))
    }
  }
  return out
}

function rsiTdx(closes, period) {
  let smaGain = null, smaLoss = null
  const out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const diff = closes[i] - closes[i - 1]
    const gain = Math.max(diff, 0), loss = Math.max(-diff, 0)
    if (smaGain === null) { smaGain = gain; smaLoss = loss }
    else { smaGain = (gain + (period - 1) * smaGain) / period; smaLoss = (loss + (period - 1) * smaLoss) / period }
    out.push(smaGain + smaLoss === 0 ? 50 : 100 * smaGain / (smaGain + smaLoss))
  }
  return out
}

const closes = bars.map((b) => b.c)
const w = rsiWilder(closes, 6)
const t = rsiTdx(closes, 6)
console.log('Wilder @target:', w[targetIdx] && w[targetIdx].toFixed(2))
console.log('TDX    @target:', t[targetIdx] && t[targetIdx].toFixed(2))

// 当天重置
const dayStart = bars.map((b) => String(b.t).slice(0, 10)).lastIndexOf(String(bars[targetIdx].t).slice(0, 10))
const dayBars = bars.slice(dayStart, targetIdx + 1)
console.log('day bars before target:', dayBars.length, dayBars.slice(0, 3).map((b) => b.t))
const wd = rsiWilder(dayBars.map((b) => b.c), 6)
const td = rsiTdx(dayBars.map((b) => b.c), 6)
console.log('Wilder(当天重置) @target:', wd[dayBars.length - 1] && wd[dayBars.length - 1].toFixed(2))
console.log('TDX(当天重置) @target:', td[dayBars.length - 1] && td[dayBars.length - 1].toFixed(2))

// 存储的 RSI6
const rsiKey = keyOf('RSI6')
const stored = JSON.parse(rows[targetIdx].values_json)[rsiKey]
console.log('dataset 里存的 RSI6:', stored)
db.close()
