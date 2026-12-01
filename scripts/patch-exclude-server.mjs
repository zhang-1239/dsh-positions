import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端 ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const oldRec = `  const record = { date, side, price, qty }`
if (!s.includes(oldRec)) throw new Error('record block not found')
s = s.replace(oldRec, `  const record = { date, side, price, qty, excluded: raw.excluded === true }`)

// 分红分支也要带 excluded
const oldDiv = `    return { date, side, amount }`
if (!s.includes(oldDiv)) throw new Error('dividend return not found')
s = s.replace(oldDiv, `    return { date, side, amount, excluded: raw.excluded === true }`)

// 动作
const anchor = "  moveRecord(state, payload) {"
const act = `  toggleExcluded(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    if (index < 0 || index >= stock.records.length) throw bad('找不到这条记录')
    stock.records[index].excluded = payload?.excluded === true
    return state
  },

  moveRecord(state, payload) {`

if (!s.includes(anchor)) throw new Error('moveRecord anchor missing')
s = s.replace(anchor, act)

writeFileSync(sp, s, 'utf8')
console.log('server excluded patched')
