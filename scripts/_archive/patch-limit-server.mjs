import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端：ui.ledgerLimit ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

s = s.replace(
  "  const ui = isObject(state.ui) ? { colorSides: state.ui.colorSides !== false } : { colorSides: true }",
  "  const ui = isObject(state.ui)\n    ? { colorSides: state.ui.colorSides !== false, ledgerLimit: Math.max(10, Math.min(500, Math.round(num(state.ui.ledgerLimit, 50)))) }\n    : { colorSides: true, ledgerLimit: 50 }"
)

const oldSetUi = `  setUi(state, payload) {
    state.ui = { colorSides: payload?.colorSides !== false }
    return state
  },`

if (!s.includes(oldSetUi)) throw new Error('setUi not found')

const newSetUi = `  setUi(state, payload) {
    const next = Object.assign({ colorSides: true, ledgerLimit: 50 }, state.ui || {})
    if (payload && payload.colorSides !== undefined) next.colorSides = payload.colorSides !== false
    if (payload && payload.ledgerLimit !== undefined) {
      next.ledgerLimit = Math.max(10, Math.min(500, Math.round(num(payload.ledgerLimit, 50))))
    }
    state.ui = next
    return state
  },`

s = s.replace(oldSetUi, newSetUi)
writeFileSync(sp, s, 'utf8')
console.log('server ledgerLimit patched')
