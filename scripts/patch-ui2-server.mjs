import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// state.ui
s = s.replace(
  "  const groupOrder = Array.isArray(state.groupOrder)",
  "  const ui = isObject(state.ui) ? { colorSides: state.ui.colorSides !== false } : { colorSides: true }\n  const groupOrder = Array.isArray(state.groupOrder)"
)
s = s.replace(
  "  return {\n    version: 1,\n    groupOrder,",
  "  return {\n    version: 1,\n    ui,\n    groupOrder,"
)

// actions: setUi + moveRecord
const anchor = "  setGroupOrder(state, payload) {"
const acts = `  setUi(state, payload) {
    state.ui = { colorSides: payload?.colorSides !== false }
    return state
  },

  moveRecord(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    const dir = num(payload?.dir, 0) > 0 ? 1 : -1
    const target = index + dir
    if (index < 0 || index >= stock.records.length || target < 0 || target >= stock.records.length) return state
    const list = stock.records.slice()
    const tmp = list[index]
    list[index] = list[target]
    list[target] = tmp
    stock.records = list
    return state
  },

  setGroupOrder(state, payload) {`

if (!s.includes(anchor)) throw new Error('anchor missing')
s = s.replace(anchor, acts)

writeFileSync(p, s, 'utf8')
console.log('server ui + moveRecord patched')
