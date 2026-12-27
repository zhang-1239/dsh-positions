import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: v[keyOf('时间')] || r.date, c: Number(v[keyOf('收盘')]) } })

const targetT = '2026-11-20 09:35'
const targetIdx = bars.findIndex((b) => String(b.t) === targetT)
console.log('target idx', targetIdx, bars[targetIdx].t, 'close', bars[targetIdx].c)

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
console.log('1min Wilder:', rsiWilder(closes, 6)[targetIdx].toFixed(2))
console.log('1min TDX:', rsiTdx(closes, 6)[targetIdx].toFixed(2))
console.log('1min Simple6:', rsiSimple(closes, 6)[targetIdx].toFixed(2))
console.log('1min Wilder per 5:', rsiWilder(closes, 5)[targetIdx].toFixed(2))
console.log('1min Wilder per 12:', rsiWilder(closes, 12)[targetIdx].toFixed(2))

// 5min 聚合
const m5 = []
for (let i = 0; i < bars.length; i++) {
  const t = String(bars[i].t); const day = t.slice(0, 10); const hm = t.slice(11, 16)
  const [h, m] = hm.split(':').map(Number)
  const bucket = Math.floor((h * 60 + m - 570) / 5)
  const key = day + '#' + bucket
  if (!m5.length || m5[m5.length - 1].key !== key) m5.push({ key, t, c: bars[i].c })
  else m5[m5.length - 1].c = bars[i].c
}
const m5idx = m5.findIndex((b) => String(b.t) === targetT || (String(b.t).slice(0, 10) === '2026-11-20' && String(b.t).slice(11, 16) === '09:35'))
console.log('5min bars', m5.length, 'target', m5idx, m5[m5idx] && m5[m5idx].t, m5[m5idx] && m5[m5idx].c)
if (m5idx >= 0) {
  const c5 = m5.map((b) => b.c)
  console.log('5min Wilder:', rsiWilder(c5, 6)[m5idx].toFixed(2))
  console.log('5min TDX:', rsiTdx(c5, 6)[m5idx].toFixed(2))
  console.log('5min Simple6:', rsiSimple(c5, 6)[m5idx].toFixed(2))
}

// 只用当天（含昨日收盘作为首根基准）
const day = '2026-11-20'
const prev = bars[targetIdx - 1]
const dayIdx = bars.findIndex((b) => String(b.t).startsWith(day))
const dayBars = bars.slice(dayIdx, targetIdx + 1)
console.log('day bars count to target:', dayBars.length, 'first', dayBars[0].t)
console.log('day TDX (no prev):', rsiTdx(dayBars.map((b) => b.c), 6)[dayBars.length - 1])
console.log('day Simple6:', rsiSimple(dayBars.map((b) => b.c), 6)[dayBars.length - 1])
db.close()
