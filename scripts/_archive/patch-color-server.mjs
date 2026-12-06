import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

s = s.replace(
  "  const record = { date, side, price, qty, excluded: raw.excluded === true }",
  "  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''\n  const record = { date, side, price, qty, excluded: raw.excluded === true, color }"
)
s = s.replace(
  "    return { date, side, amount, excluded: raw.excluded === true }",
  "    return { date, side, amount, excluded: raw.excluded === true, color }"
)

// 动作：设置行颜色
const anchor = "  toggleExcluded(state, payload) {"
const act = `  setRecordColor(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条记录')
    const color = String(payload?.color || '')
    stock.records[index].color = /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : ''
    return state
  },

  toggleExcluded(state, payload) {`

if (!s.includes(anchor)) throw new Error('anchor missing')
s = s.replace(anchor, act)

writeFileSync(sp, s, 'utf8')
console.log('server record color patched')
