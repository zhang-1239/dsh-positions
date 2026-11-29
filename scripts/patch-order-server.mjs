import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// stock.order
s = s.replace(
  "    variant: str(raw.variant).slice(0, 40),",
  "    variant: str(raw.variant).slice(0, 40),\n    order: Math.max(0, num(raw.order, 0)),"
)

// state.groupOrder
s = s.replace(
  "  let columns = Array.isArray(state.columns) ? state.columns.map(normalizeColumn).filter(Boolean) : []",
  "  const groupOrder = Array.isArray(state.groupOrder) ? state.groupOrder.map((g) => str(g).trim()).filter(Boolean) : []\n  let columns = Array.isArray(state.columns) ? state.columns.map(normalizeColumn).filter(Boolean) : []"
)
s = s.replace(
  "  return {\n    version: 1,\n    charts,",
  "  return {\n    version: 1,\n    groupOrder,\n    charts,"
)

// actions
const anchor = "  setVariant(state, payload) {"
const actions = `  setGroupOrder(state, payload) {
    const order = Array.isArray(payload?.order) ? payload.order.map((g) => str(g).trim()).filter(Boolean) : []
    state.groupOrder = Array.from(new Set(order))
    return state
  },

  moveStock(state, payload) {
    const name = str(payload?.name).trim()
    const dir = num(payload?.dir, 0) > 0 ? 1 : -1
    const stock = findStock(state, name)
    if (!stock) throw bad('找不到这只股票')
    const group = stock.group || ''
    const siblings = state.stocks.filter((s) => (s.group || '') === group).sort((a, b) => (a.order || 0) - (b.order || 0))
    const index = siblings.findIndex((s) => s.name === name)
    const target = index + dir
    if (index < 0 || target < 0 || target >= siblings.length) return state
    const list = siblings.slice()
    const tmp = list[index]
    list[index] = list[target]
    list[target] = tmp
    list.forEach((item, i) => { item.order = i })
    return state
  },

  setVariant(state, payload) {`

if (!s.includes(anchor)) throw new Error('setVariant anchor missing')
s = s.replace(anchor, actions)

writeFileSync(p, s, 'utf8')
console.log('server ordering patched')
