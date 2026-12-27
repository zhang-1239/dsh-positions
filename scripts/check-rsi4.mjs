import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => {
  const v = JSON.parse(r.values_json)
  return {
    t: String(v[keyOf('时间')] || r.date),
    c: Number(v[keyOf('收盘')]),
    vwap: Number(v[keyOf('均价线')]),
    vol: Number(v[keyOf('总手')]),
    amt: Number(v[keyOf('金额')])
  }
})
const targetIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function rsiWilder(closes, period) {
  let g = 0, l = 0
  const out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const d = closes[i] - closes[i - 1]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (i <= period) { g += gain / period; l += loss / period; out.push(i < period ? null : (l === 0 ? 100 : 100 - 100 / (1 + g / l))) }
    else { g = (g * (period - 1) + gain) / period; l = (l * (period - 1) + loss) / period; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)) }
  }
  return out
}

const series = {
  close: bars.map((b) => b.c),
  vwap: bars.map((b) => b.vwap).filter((x) => Number.isFinite(x)) && bars.map((b) => b.vwap)
}
for (const [name, arr] of Object.entries(series)) {
  const valid = arr.every((x) => Number.isFinite(x))
  console.log(name, 'valid:', valid, 'target value:', arr[targetIdx], 'RSI6:', valid ? rsiWilder(arr, 6)[targetIdx].toFixed(2) : 'n/a')
}
console.log('target bar:', JSON.stringify(bars[targetIdx]))
console.log('prev bars:')
for (let k = targetIdx - 7; k <= targetIdx; k++) console.log(k, bars[k].t, bars[k].c, bars[k].vwap)
db.close()
