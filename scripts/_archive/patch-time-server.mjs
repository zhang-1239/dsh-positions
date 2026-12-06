import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 记录支持日期+时间
const old = `  const date = str(raw.date)
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) return null`
if (!s.includes(old)) throw new Error('date guard not found')

const neu = `  const rawDate = str(raw.date)
  const dateMatch = /^(\\d{4}-\\d{2}-\\d{2})(?:[ T](\\d{2}:\\d{2}(?::\\d{2})?))?$/.exec(rawDate)
  if (!dateMatch) return null
  const date = dateMatch[1]
  const time = dateMatch[2] || str(raw.time).slice(0, 8)`
s = s.replace(old, neu)

// 2) 记录对象带 time
s = s.replace(
  "  const record = { date, side, price, qty, excluded: raw.excluded === true, color }",
  "  const record = { date, time, side, price, qty, excluded: raw.excluded === true, color }"
)
s = s.replace(
  "  if (side === '分红' || side === '红利税') {",
  "  if (side === '分红' || side === '红利税') {"
)
s = s.replace(
  "    return { date, side, amount, excluded: raw.excluded === true, color }",
  "    return { date, time, side, amount, excluded: raw.excluded === true, color }"
)

// 3) 排序动作
const anchor = "  moveRecord(state, payload) {"
const act = `  sortRecords(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    stock.records = stock.records
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        const ka = String(a.r.date) + 'T' + String(a.r.time || '00:00:00')
        const kb = String(b.r.date) + 'T' + String(b.r.time || '00:00:00')
        return ka === kb ? a.i - b.i : ka.localeCompare(kb)
      })
      .map((x) => x.r)
    return state
  },

  moveRecord(state, payload) {`

if (!s.includes(anchor)) throw new Error('moveRecord anchor missing')
s = s.replace(anchor, act)

writeFileSync(p, s, 'utf8')
console.log('record time + sortRecords patched')
