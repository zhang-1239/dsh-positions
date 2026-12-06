import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 记录带分组字段
s = s.replace(
  "  const record = { date, time, side, price, qty, excluded: raw.excluded === true, color }",
  "  const groupId = /^[A-Za-z0-9_-]{1,24}$/.test(String(raw.groupId || '')) ? String(raw.groupId) : ''\n  const groupLabel = str(raw.groupLabel).slice(0, 12)\n  const record = { date, time, side, price, qty, excluded: raw.excluded === true, color, groupId, groupLabel }"
)
s = s.replace(
  "    return { date, time, side, amount, excluded: raw.excluded === true, color }",
  "    return { date, time, side, amount, excluded: raw.excluded === true, color, groupId, groupLabel }"
)

// 分组动作
const anchor = "  sortRecords(state, payload) {"
const acts = `  setRecordsGroup(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const indexes = Array.isArray(payload?.indexes) ? payload.indexes.map((n) => Number(n)) : []
    const groupId = String(payload?.groupId || '').slice(0, 24)
    const groupLabel = str(payload?.groupLabel).slice(0, 12)
    if (!groupId || !groupLabel) throw bad('分组信息不完整')
    const chartRule = payload?.chartRule === true
    for (const index of indexes) {
      const record = stock.records[index]
      if (!record) continue
      record.groupId = groupId
      record.groupLabel = groupLabel
      if (chartRule) record.excluded = record.side === '买入'
    }
    return state
  },

  clearRecordsGroup(state, payload) {
    const stock = findStock(state, str(payload?.name).trim())
    if (!stock) throw bad('找不到这只股票')
    const indexes = Array.isArray(payload?.indexes) ? payload.indexes.map((n) => Number(n)) : []
    for (const index of indexes) {
      const record = stock.records[index]
      if (!record) continue
      record.groupId = ''
      record.groupLabel = ''
    }
    return state
  },

  sortRecords(state, payload) {`

if (!s.includes(anchor)) throw new Error('sortRecords anchor missing')
s = s.replace(anchor, acts)

writeFileSync(p, s, 'utf8')
console.log('record group actions patched')
