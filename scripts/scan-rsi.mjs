import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const targetIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')
const closesAll = bars.map((b) => b.c)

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

// 1min 找哪个周期接近 36.36
for (let p = 2; p <= 24; p++) {
  const v = rsiWilder(closesAll, p)[targetIdx]
  if (v && Math.abs(v - 36.36) < 2) console.log('1min period', p, '→', v.toFixed(2))
}

// 1min 找哪个时间接近 36.36
const r6 = rsiWilder(closesAll, 6)
for (let i = targetIdx - 30; i <= targetIdx + 60; i++) {
  if (i >= 0 && r6[i] && Math.abs(r6[i] - 36.36) < 1) console.log('near time', bars[i].t, '→', r6[i].toFixed(2))
}

// 聚合到 N 分钟
function agg(bars, n) {
  const out = []
  let cur = null
  for (const b of bars) {
    const day = b.t.slice(0, 10)
    const [h, m] = b.t.slice(11, 16).split(':').map(Number)
    const mins = h * 60 + m - 570
    const bucket = Math.floor(Math.max(0, mins) / n)
    const key = day + '#' + bucket
    if (!cur || cur.key !== key) { cur = { key, t: b.t, c: b.c }; out.push(cur) }
    else cur.c = b.c
  }
  return out
}
for (const n of [3, 5, 10, 15, 30, 60]) {
  const a = agg(bars, n)
  const idx = a.findIndex((x) => x.t.slice(0, 10) === '2026-11-20')
  const tgt = a.findIndex((x) => x.t.slice(0, 10) === '2026-11-20' && x.t.slice(11, 16) === '09:35')
  for (let p = 2; p <= 12; p++) {
    const v = rsiWilder(a.map((x) => x.c), p)[tgt]
    if (v && Math.abs(v - 36.36) < 2) console.log(n + 'min period', p, '→', v.toFixed(2), 'target', a[tgt] && a[tgt].t)
  }
}
db.close()
