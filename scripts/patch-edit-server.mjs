import { readFileSync, writeFileSync } from 'node:fs'

// ---------------- 服务端：updateRecord ----------------
const sp = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(sp, 'utf8')

const anchor = "  toggleExcluded(state, payload) {"
const act = `  updateRecord(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const index = num(payload?.index, -1)
    const current = stock.records[index]
    if (!current) throw bad('找不到这条记录')
    const patch = isObject(payload?.patch) ? payload.patch : {}
    const next = Object.assign({}, current)
    if (patch.date !== undefined) next.date = str(patch.date)
    if (patch.side !== undefined) next.side = str(patch.side)
    if (patch.price !== undefined) next.price = patch.price
    if (patch.qty !== undefined) next.qty = patch.qty
    if (patch.feeOverride !== undefined) {
      next.feeOverride = patch.feeOverride === '' || patch.feeOverride === null ? undefined : patch.feeOverride
    }
    if (patch.amount !== undefined) next.amount = patch.amount
    const normalized = normalizeRecord(next)
    if (!normalized) throw bad('改完的数据不合法')
    stock.records[index] = normalized
    return state
  },

  toggleExcluded(state, payload) {`

if (!s.includes(anchor)) throw new Error('anchor missing')
s = s.replace(anchor, act)
writeFileSync(sp, s, 'utf8')
console.log('server updateRecord patched')
