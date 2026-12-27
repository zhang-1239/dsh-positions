import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')
const dayStart = bars.findIndex((b) => b.t.startsWith('2026-11-20'))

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
function wilder(closes, period) {
  let g = 0, l = 0, out = []
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { out.push(null); continue }
    const d = closes[i] - closes[i - 1]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (i <= period) { g += gain / period; l += loss / period; out.push(i < period ? null : (l === 0 ? 100 : 100 - 100 / (1 + g / l))) }
    else { g = (g * (period - 1) + gain) / period; l = (l * (period - 1) + loss) / period; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)) }
  }
  return out
}

const dayBars = bars.slice(dayStart, tIdx + 1)
const dayCloses = dayBars.map((b) => b.c)
const prevClose = bars[dayStart - 1].c
console.log('day bars:', dayBars.map((b) => b.t.slice(11) + '=' + b.c).join(' '))
console.log('prev close:', prevClose)

console.log('day TDX:', tdx(dayCloses, 6).slice(-1)[0])
console.log('day Wilder:', wilder(dayCloses, 6).slice(-1)[0])
console.log('day TDX with prev:', tdx([prevClose].concat(dayCloses), 6).slice(-1)[0])
console.log('day Wilder with prev:', wilder([prevClose].concat(dayCloses), 6).slice(-1)[0])
// 去掉 09:30
const no0930 = bars.slice(dayStart + 1, tIdx + 1).map((b) => b.c)
console.log('day TDX (从09:31):', tdx(no0930, 6).slice(-1)[0])
console.log('day TDX (从09:31 +prev):', tdx([prevClose].concat(no0930), 6).slice(-1)[0])
// 连续序列里最后6根仅用 simple
const last6 = bars.slice(tIdx - 5, tIdx + 1).map((b) => b.c)
let up = 0, dn = 0
for (let i = 1; i < last6.length; i++) { const d = last6[i] - last6[i - 1]; if (d > 0) up += d; else dn -= d }
console.log('simple last6:', dn === 0 ? 100 : 100 - 100 / (1 + up / dn))
// 5天? 涨停? skip
db.close()
