import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('C:\\Users\\lenovo\\AppData\\Local\\dsh-positions\\positions.sqlite', { readOnly: true })
const ds = db.prepare("SELECT id, fields FROM datasets WHERE name LIKE '%分时_带时间%'").get()
const fields = JSON.parse(ds.fields)
const keyOf = (label) => { const f = fields.find((x) => x.label === label); return f && f.key }
const rows = db.prepare('SELECT date, values_json FROM dataset_rows WHERE dataset_id = ? ORDER BY rowid').all(ds.id)
const bars = rows.map((r) => { const v = JSON.parse(r.values_json); return { t: String(v[keyOf('时间')] || r.date), c: Number(v[keyOf('收盘')]) } })
const tIdx = bars.findIndex((b) => b.t === '2026-11-20 09:35')

function run(period, rule) {
  // rule: 'gap' 计入隔夜; 'skip' 跨日不更新; 'dayfirst' 跨日以当日第一根为基线(不更新) ; 'dropfirst' 去掉每日第一根
  let g = null, l = null
  let out = null
  let prev = null
  let prevDay = ''
  for (let i = 0; i < bars.length; i++) {
    const day = bars[i].t.slice(0, 10)
    const c = bars[i].c
    if (i === 0) { prev = c; prevDay = day; continue }
    if (day !== prevDay) {
      prevDay = day
      if (rule === 'skip' || rule === 'dayfirst') {
        // 不更新，沿用
        if (i === tIdx) out = g === null ? null : (g + l === 0 ? 50 : 100 * g / (g + l))
        prev = c
        continue
      }
      if (rule === 'dropfirst') {
        // 当天的第一根当基准，不参与差分
        prev = c
        continue
      }
      // rule gap: fallthrough compare with prev
    }
    const d = c - prev
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
    if (i === tIdx) out = g + l === 0 ? 50 : 100 * g / (g + l)
    prev = c
  }
  return out
}
for (const p of [5, 6, 7]) {
  for (const rule of ['gap', 'skip', 'dayfirst', 'dropfirst']) {
    console.log('period', p, rule, '→', run(p, rule))
  }
}

// 敏感性：最后几根收盘价微调
function runSkip(closesAll, period) {
  let g = null, l = null
  for (let i = 1; i < closesAll.length; i++) {
    const sameDay = bars[i].t.slice(0, 10) === bars[i - 1].t.slice(0, 10)
    if (!sameDay) continue
    const d = closesAll[i] - closesAll[i - 1]
    const gain = Math.max(d, 0), loss = Math.max(-d, 0)
    if (g === null) { g = gain; l = loss } else { g = (gain + (period - 1) * g) / period; l = (loss + (period - 1) * l) / period }
  }
  return g + l === 0 ? 50 : 100 * g / (g + l)
}
const baseCloses = bars.map((b) => b.c)
for (const delta of [-0.02, -0.01, 0, 0.01, 0.02]) {
  const cc = baseCloses.slice()
  cc[tIdx] = cc[tIdx] + delta
  console.log('last close', cc[tIdx], '→ RSI6', runSkip(cc, 6).toFixed(2))
}
db.close()
