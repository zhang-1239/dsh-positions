import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 日志：单日期 + 兼容旧 startDate
const oldLog = `  const startDate = str(raw.startDate)
  const endDate = str(raw.endDate)
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(startDate) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(endDate)) return null`
if (!s.includes(oldLog)) throw new Error('log date block not found')
s = s.replace(oldLog, `  const date = str(raw.date) || str(raw.startDate)
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) return null`)

s = s.replace(`    startDate,
    endDate,
    symbol: symbol.slice(0, 40),`, `    date,
    symbol: symbol.slice(0, 40),`)

// 2) 收集箱 + 字段标准
const anchor = "function normalizeCard(raw) {"
const add = `function normalizeInbox(raw) {
  if (!isObject(raw)) return null
  const text = str(raw.text).trim()
  if (!text) return null
  return {
    id: str(raw.id).trim() || 'in-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    text: text.slice(0, 2000),
    tag: ['term', 'idea'].includes(raw.tag) ? raw.tag : 'idea',
    convertedTo: ['card', 'standard'].includes(raw.convertedTo) ? raw.convertedTo : '',
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

function normalizeStandard(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  return {
    id: str(raw.id).trim() || 'std-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    name: name.slice(0, 60),
    tag: str(raw.tag).slice(0, 20),
    logic: str(raw.logic).slice(0, 1000),
    note: str(raw.note).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

` + anchor
if (!s.includes(anchor)) throw new Error('card anchor missing')
s = s.replace(anchor, add)

// 3) store 结构
s = s.replace(
  "  const cards = Array.isArray(data.cards) ? data.cards.map(normalizeCard).filter(Boolean) : []",
  `  const inbox = Array.isArray(data.inbox) ? data.inbox.map(normalizeInbox).filter(Boolean) : []
  const standards = Array.isArray(data.standards) ? data.standards.map(normalizeStandard).filter(Boolean) : []
  const cards = Array.isArray(data.cards) ? data.cards.map(normalizeCard).filter(Boolean) : []`
)
s = s.replace(
  "  return { version: 2, items, values, cards, logs }",
  "  return { version: 3, items, values, inbox, standards, cards, logs }"
)

// 4) 动作
const actionAnchor = "    saveCard(state, payload) {"
const acts = `    addInbox(state, payload) {
      const item = normalizeInbox(payload)
      if (!item) throw bad('内容不能为空')
      state.inbox.push(item)
      return state
    },
    deleteInbox(state, payload) {
      const id = str(payload?.id).trim()
      state.inbox = state.inbox.filter((i) => i.id !== id)
      return state
    },
    convertInbox(state, payload) {
      const id = str(payload?.id).trim()
      const to = payload?.to === 'standard' ? 'standard' : 'card'
      const item = state.inbox.find((i) => i.id === id)
      if (!item) throw bad('找不到这条速记')
      if (to === 'card') {
        state.cards.push(normalizeCard({ name: item.text.slice(0, 40), tag: '', ifText: '', thenText: '', elseText: '' }))
      } else {
        state.standards.push(normalizeStandard({ name: item.text.slice(0, 40), tag: '', logic: '', note: item.text }))
      }
      item.convertedTo = to
      return state
    },
    saveStandard(state, payload) {
      const std = normalizeStandard(payload?.standard)
      if (!std) throw bad('标准名称不能为空')
      const index = state.standards.findIndex((x) => x.id === std.id)
      if (index >= 0) state.standards[index] = std
      else state.standards.push(std)
      return state
    },
    deleteStandard(state, payload) {
      const id = str(payload?.id).trim()
      state.standards = state.standards.filter((x) => x.id !== id)
      return state
    },

` + actionAnchor

if (!s.includes(actionAnchor)) throw new Error('saveCard anchor missing')
s = s.replace(actionAnchor, acts)

writeFileSync(p, s, 'utf8')
console.log('inbox + standards + log date patched')
