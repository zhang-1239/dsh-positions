import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')
const closes = bars.map((b) => b.c)

// EMA RSI
function emaRsi(closes, period) {
  const k = 2 / (period + 1)
  let ag = null, al = null
  const out = []
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1]
    const g = Math.max(d, 0), l = Math.max(-d, 0)
    ag = ag === null ? g : g * k + ag * (1 - k)
    al = al === null ? l : l * k + al * (1 - k)
    out.push(ag + al === 0 ? 50 : 100 * ag / (ag + al))
  }
  return out
}
for (let p = 3; p <= 12; p++) {
  const v = emaRsi(closes, p)[tIdx - 1]
  console.log('EMA RSI period', p, '→', v.toFixed(2))
}

// 6-period RSI on 5min with shift 1 printed for each period
function agg(bars, n, shift) {
  const out = []; let cur = null
  for (const b of bars) {
    const day = b.t.slice(0, 10)
    const [h, m] = b.t.slice(11, 16).split(':').map(Number)
    const bucket = Math.floor((h * 60 + m - 570 - shift) / n)
    const key = day + '#' + bucket
    if (!cur || cur.key !== key) { cur = { key, t: b.t, c: b.c }; out.push(cur) } else cur.c = b.c
  }
  return out
}
function tdx(closes, period) {
  let g = null, l = null, out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const d = closes[i] - closes[i - 1]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
    out.push(g + l === 0 ? 50 : 100 * g / (g + l))
  }
  return out
}
for (const sh of [0, 1, 2]) {
  const a = agg(bars, 5, sh)
  const tgt = a.findIndex((x) => x.t.charAt(0) !== '' && x.t.slice(0, 10) === '2026-11-20' && x.t.slice(11, 16) === '09:35')
  console.log('5min shift', sh, 'target idx', tgt, tgt >= 0 ? a[tgt].t : '-', tgt >= 0 ? a[tgt].c : '')
  if (tgt >= 0) console.log('  RSI6:', tdx(a.map((x) => x.c), 6)[tgt].toFixed(2))
}
db.close()
