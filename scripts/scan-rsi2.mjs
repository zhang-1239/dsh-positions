import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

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

function aggEnding(bars, n) {
  const out = []
  let cur = null
  for (const b of bars) {
    const day = b.t.slice(0, 10)
    const [h, m] = b.t.slice(11, 16).split(':').map(Number)
    const mins = h * 60 + m
    const bucket = Math.floor((mins - 571) / n) // 09:31 -> 0, ends at 09:30+n
    const key = day + '#' + bucket
    if (!cur || cur.key !== key) { cur = { key, t: b.t, c: b.c }; out.push(cur) } else cur.c = b.c
  }
  return out
}
for (const n of [3, 5, 10, 15, 30, 60]) {
  for (const shift of [0, 1]) {
    const a = (() => {
      const out = []; let cur = null
      for (const b of bars) {
        const day = b.t.slice(0, 10)
        const [h, m] = b.t.slice(11, 16).split(':').map(Number)
        const mins = h * 60 + m - 570
        const bucket = Math.floor((mins - shift) / n)
        const key = day + '#' + bucket
        if (!cur || cur.key !== key) { cur = { key, t: b.t, c: b.c }; out.push(cur) } else cur.c = b.c
      }
      return out
    })()
    const tgt = a.findIndex((x) => x.t.slice(0, 10) === '2026-11-20' && x.t.slice(11, 16) === '09:35')
    if (tgt < 0) continue
    for (let p = 2; p <= 14; p++) {
      const v = tdx(a.map((x) => x.c), p)[tgt]
      if (v && Math.abs(v - 36.36) < 1.5) console.log(n + 'min shift ' + shift + ' period ' + p + ' → ' + v.toFixed(2) + ' bar ' + a[tgt].t)
    }
  }
}
db.close()
