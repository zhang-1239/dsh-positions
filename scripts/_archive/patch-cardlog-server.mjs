import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 常量
s = s.replace(
  "const THEORY_TYPES = ['term', 'idea', 'strategy']",
  "const THEORY_TYPES = ['term', 'idea']\nconst CARD_TAGS = ['游资', '机构', '红利', '周期错位']\nconst LOG_STAGES = ['突破期', '回踩期', '震荡期']\nconst EMOTIONS_BEFORE = ['冷静', 'FOMO', '恐慌', '犹豫']\nconst EMOTIONS_AFTER = ['踏实', '焦虑', '后悔']"
)

// 2) 新数据模型规范化
const anchor = "function normalizeTheoryStore(raw) {"
const newNorm = `function normalizeCard(raw) {
  if (!isObject(raw)) return null
  const name = str(raw.name).trim()
  if (!name) return null
  return {
    id: str(raw.id).trim() || 'card-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    name: name.slice(0, 60),
    tag: CARD_TAGS.includes(raw.tag) ? raw.tag : CARD_TAGS[0],
    ifText: str(raw.ifText).slice(0, 500),
    thenText: str(raw.thenText).slice(0, 500),
    elseText: str(raw.elseText).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

function normalizeLog(raw) {
  if (!isObject(raw)) return null
  const symbol = str(raw.symbol).trim()
  const cardId = str(raw.cardId).trim()
  if (!symbol || !cardId) return null
  const startDate = str(raw.startDate)
  const endDate = str(raw.endDate)
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(startDate) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(endDate)) return null
  return {
    id: str(raw.id).trim() || 'log-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
    startDate,
    endDate,
    symbol: symbol.slice(0, 40),
    stage: LOG_STAGES.includes(raw.stage) ? raw.stage : LOG_STAGES[0],
    cardId,
    entryReason: str(raw.entryReason).slice(0, 500),
    emotionBefore: EMOTIONS_BEFORE.includes(raw.emotionBefore) ? raw.emotionBefore : EMOTIONS_BEFORE[0],
    emotionAfter: EMOTIONS_AFTER.includes(raw.emotionAfter) ? raw.emotionAfter : EMOTIONS_AFTER[0],
    planned: raw.planned === true,
    deviation: str(raw.deviation).slice(0, 500),
    pnl: Number.isFinite(Number(raw.pnl)) ? Number(raw.pnl) : 0,
    pnlRatio: Number.isFinite(Number(raw.pnlRatio)) ? Number(raw.pnlRatio) : 0,
    maxDrawdown: Number.isFinite(Number(raw.maxDrawdown)) ? Number(raw.maxDrawdown) : 0,
    review: str(raw.review).slice(0, 500),
    createdAt: str(raw.createdAt) || new Date().toISOString()
  }
}

` + anchor

if (!s.includes(anchor)) throw new Error('store anchor missing')
s = s.replace(anchor, newNorm)

// 3) 存储结构：cards + logs
s = s.replace(
  "  return { version: 1, items, values }",
  `  const cards = Array.isArray(data.cards) ? data.cards.map(normalizeCard).filter(Boolean) : []
  const logs = Array.isArray(data.logs) ? data.logs.map(normalizeLog).filter((l) => l && cards.some((c) => c.id === l.cardId)) : []
  return { version: 2, items, values, cards, logs }`
)

// 4) 动作
const actionAnchor = "    setValue(state, payload) {"
const acts = `    saveCard(state, payload) {
      const card = normalizeCard(payload?.card)
      if (!card) throw bad('策略卡名称不能为空')
      const index = state.cards.findIndex((c) => c.id === card.id)
      if (index >= 0) state.cards[index] = Object.assign({}, state.cards[index], card)
      else state.cards.push(card)
      return state
    },
    deleteCard(state, payload) {
      const id = str(payload?.id).trim()
      state.cards = state.cards.filter((c) => c.id !== id)
      state.logs = state.logs.filter((l) => l.cardId !== id)
      return state
    },
    saveLog(state, payload) {
      const log = normalizeLog(payload?.log)
      if (!log) throw bad('交易日志缺少必填项（日期范围 / 标的 / 策略卡）')
      if (!state.cards.some((c) => c.id === log.cardId)) throw bad('关联的策略卡不存在')
      const index = state.logs.findIndex((l) => l.id === log.id)
      if (index >= 0) state.logs[index] = Object.assign({}, state.logs[index], log)
      else state.logs.push(log)
      return state
    },
    deleteLog(state, payload) {
      const id = str(payload?.id).trim()
      state.logs = state.logs.filter((l) => l.id !== id)
      return state
    },

` + actionAnchor

if (!s.includes(actionAnchor)) throw new Error('setValue anchor missing')
s = s.replace(actionAnchor, acts)

writeFileSync(p, s, 'utf8')
console.log('theory cards + logs server patched')
