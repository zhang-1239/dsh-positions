import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function stateUntil(endIdx, period) {
  let g = null, l = null
  for (let i = 1; i <= endIdx; i++) {
    if (bars[i].t.slice(0, 10) !== bars[i - 1].t.slice(0, 10)) continue
    const d = bars[i].c - bars[i - 1].c
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
  }
  return { g, l }
}
const before = stateUntil(tIdx - 1, 6)
console.log('state before 09:35:', before)
const prevClose = bars[tIdx - 1].c
for (let delta = -0.05; delta <= 0.05; delta += 0.005) {
  const c = bars[tIdx].c + delta
  const d = c - prevClose
  const gain = Math.max(d, 0), loss = Math.max(-d, 0)
  const g = (gain + 5 * before.g) / 6, l = (loss + 5 * before.l) / 6
  console.log('close', c.toFixed(2), '→ RSI6', (100 * g / (g + l)).toFixed(2))
}
db.close()
