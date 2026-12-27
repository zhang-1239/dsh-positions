import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function diffs(bars, skipGap) {
  const out = [null]
  for (let i = 1; i < bars.length; i++) {
    const sameDay = String(bars[i].t).slice(0, 10) === String(bars[i - 1].t).slice(0, 10)
    if (skipGap && !sameDay) { out.push(0); continue }
    out.push(bars[i].c - bars[i - 1].c)
  }
  return out
}
function tdxFromDiffs(ds, period) {
  let g = null, l = null, out = []
  for (let i = 1; i < ds.length; i++) {
    const d = ds[i]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
    out.push(g + l === 0 ? 50 : 100 * g / (g + l))
  }
  return out
}
function wilderFromDiffs(ds, period) {
  let g = 0, l = 0, out = []
  for (let i = 1; i < ds.length; i++) {
    const d = ds[i]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (i <= period) { g += gain / period; l += loss / period; out.push(i < period ? null : (l === 0 ? 100 : 100 - 100 / (1 + g / l))) }
    else { g = (g * (period - 1) + gain) / period; l = (l * (period - 1) + loss) / period; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)) }
  }
  return out
}

for (const skip of [false, true]) {
  const d = diffs(bars, skip)
  for (let p = 2; p <= 24; p++) {
    const tv = tdxFromDiffs(d, p)[tIdx - 1]
    const wv = wilderFromDiffs(d, p)[tIdx - 1]
    for (const [name, v] of [['TDX', tv], ['Wilder', wv]]) {
      if (v && Math.abs(v - 36.36) < 2) console.log('skipGap', skip, 'period', p, name, v.toFixed(2))
    }
  }
}
// 只看 09:30 之后当天, 但 overnight gap 跳过 & Wilder on today's 6 diffs?
console.log('done')
db.close()
