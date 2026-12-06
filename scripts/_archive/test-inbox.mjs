const base = 'http://127.0.0.1:62170'
const act = async (type, payload) => {
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}
const get = async () => (await fetch(base + '/theory/state')).json()

const a = await act('addInbox', { text: '反抽黄线不过就是诱多', tag: 'idea' })
console.log('速记:', a.ok, a.theory.inbox.length)
const id = a.theory.inbox[0].id

const b = await act('convertInbox', { id, to: 'card' })
console.log('转策略卡:', b.ok, '| 卡数:', b.theory.cards.length, '| 已标记:', b.theory.inbox[0].convertedTo)

const c = await act('saveStandard', { standard: { name: '机构趋势股标准', tag: '机构', logic: '市值>500亿 AND 换手率<5%', note: '' } })
console.log('字段标准:', c.ok, c.theory.standards.length)

const d = await act('saveLog', {
  log: { date: '2026-12-03', symbol: '中航光电', stage: '震荡期', cardId: b.theory.cards[0].id, entryReason: '因为反抽缩量，所以卖出', emotionBefore: '冷静', emotionAfter: '踏实', planned: true, pnl: 200, pnlRatio: 2.1, review: 'ok' }
})
console.log('日志:', d.ok, d.theory.logs.length, '| 日期:', d.theory.logs[0].date)

const st = await get()
console.log('结构:', Object.keys(st.theory).join(','))
