import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function stateAt(idx, period) {
  let g = null, l = null
  for (let i = 1; i <= idx; i++) {
    if (bars[i].t.slice(0, 10) !== bars[i - 1].t.slice(0, 10)) continue
    const d = bars[i].c - bars[i - 1].c
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
  }
  return { g, l }
}
const st = stateAt(tIdx, 6)
console.log('state g/l:', st, 'RSI:', 100 * st.g / (st.g + st.l))

// 容忍误差：要让 RSI=36.36，最后一根的 diff 需要是多少
const gPrev = st.g, lPrev = st.l
// RSI 36.36 => g'/l' = 0.571357...
const r = 36.36 / (100 - 36.36)
// g' = (gain + 5*gPrev)/6 ; l' = (loss + 5*lPrev)/6
// 写成一元方程：gain = max(d,0), loss = max(-d,0)，d = c - 31.94
function solve() {
  for (let d = -0.4; d <= 0.4; d += 0.0005) {
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    const g2 = (gain + 5 * gPrev) / 6, l2 = (loss + 5 * lPrev) / 6
    const rsi = 100 * g2 / (g2 + l2)
    if (Math.abs(rsi - 36.36) < 0.01) return { d, rsi, close: 31.94 + d }
  }
  return null
}
console.log('需最后一根 diff ≈', solve())
// 若上一根 09:34 收盘稍有不同呢（把 09:34 也当变量，09:35 固定 31.80）
const t937 = bars[tIdx]
console.log('target close', t937.c, 'prev close', bars[tIdx - 1].c)
db.close()
