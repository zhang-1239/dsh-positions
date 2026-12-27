import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%日K线%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label || x.label.startsWith(label)); return f && f.key }
console.log('close key:', keyOf('收盘价'), 'date key:', fields[0].label, fields[0].key)
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[fields[0].key] || r.date), c: Number(v[keyOf('收盘价')]) } })
const targetIdx = bars.findIndex((b) => b.t.startsWith('2026-11-20'))
console.log('daily target idx', targetIdx, bars[targetIdx])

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
function rsiTdx(closes, period) {
  let g = null, l = null
  const out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const d = closes[i] - closes[i - 1]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss }
    else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
    out.push(g + l === 0 ? 50 : 100 * g / (g + l))
  }
  return out
}
function rsiSimple(closes, period) {
  const out = []
  for (let i = 0; i < closes.length; i++) {
    if (i < period) { out.push(null); continue }
    let up = 0, down = 0
    for (let k = i - period + 1; k <= i; k++) { const d = closes[k] - closes[k - 1]; if (d > 0) up += d; else down -= d }
    out.push(down === 0 ? 100 : 100 - 100 / (1 + up / down))
  }
  return out
}

const closes = bars.map((b) => b.c)
console.log('daily Wilder6:', rsiWilder(closes, 6)[targetIdx], 'TDX6:', rsiTdx(closes, 6)[targetIdx], 'Simple6:', rsiSimple(closes, 6)[targetIdx])
console.log('daily Wilder12:', rsiWilder(closes, 12)[targetIdx], 'TDX12:', rsiTdx(closes, 12)[targetIdx])
db.close()
