import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 字段标准加输出字段/内容
s = s.replace(
  `    logic: str(raw.logic).slice(0, 1000),
    note: str(raw.note).slice(0, 500),`,
  `    logic: str(raw.logic).slice(0, 1000),
    output: str(raw.output).slice(0, 60),
    content: str(raw.content).slice(0, 1000),
    note: str(raw.note).slice(0, 500),`
)

// 收集箱编辑
const anchor = "    deleteInbox(state, payload) {"
const act = `    updateInbox(state, payload) {
      const id = str(payload?.id).trim()
      const item = state.inbox.find((i) => i.id === id)
      if (!item) throw bad('找不到这条速记')
      const text = str(payload?.text).trim()
      if (!text) throw bad('内容不能为空')
      item.text = text.slice(0, 2000)
      if (['term', 'idea'].includes(payload?.tag)) item.tag = payload.tag
      return state
    },
    deleteInbox(state, payload) {`

if (!s.includes(anchor)) throw new Error('inbox anchor missing')
s = s.replace(anchor, act)

writeFileSync(p, s, 'utf8')
console.log('inbox update + standard fields patched')
