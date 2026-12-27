import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function carry(period) {
  let g = null, l = null
  const out = []
  for (let i = 0; i < bars.length; i++) {
    const sameDay = i > 0 && String(bars[i].t).slice(0, 10) === String(bars[i - 1].t).slice(0, 10)
    if (i === 0) { out.push(null); continue }
    if (!sameDay) {
      // 沿用昨日 RSI，不把隔夜跳空计入涨跌
      out.push(g === null ? null : (g + l === 0 ? 50 : 100 * g / (g + l)))
      continue
    }
    const d = bars[i].c - bars[i - 1].c
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
    out.push(g + l === 0 ? 50 : 100 * g / (g + l))
  }
  return out
}
for (let p = 3; p <= 12; p++) {
  const v = carry(p)[tIdx]
  console.log('carry over gap, period', p, '→', v && v.toFixed(2))
}
db.close()
