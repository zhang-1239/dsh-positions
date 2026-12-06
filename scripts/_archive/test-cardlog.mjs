const base = 'http://127.0.0.1:60777'
const act = async (type, payload) => {
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const card = await act('saveCard', {
  card: { name: '无量反抽卖出', tag: '游资', ifText: '价格触及均价线 AND RSI>75', thenText: '卖做T仓位', elseText: '跌破前低止损' }
})
console.log('建卡:', card.ok, card.theory.cards.length)
const cardId = card.theory.cards[0].id

const log = await act('saveLog', {
  log: {
    startDate: '2026-11-20', endDate: '2026-11-21', symbol: '中航光电', stage: '震荡期',
    cardId, entryReason: '因为反抽黄线且量能萎缩，所以卖出做T仓位',
    emotionBefore: '冷静', emotionAfter: '焦虑', planned: true,
    pnl: 120.5, pnlRatio: 1.4, maxDrawdown: 0.8, review: '执行到位'
  }
})
console.log('建日志:', log.ok, log.theory.logs.length, '| 关联卡:', log.theory.logs[0].cardId === cardId)

const state = await (await fetch(base + '/theory/state')).json()
console.log('结构:', Object.keys(state.theory).join(', '), '| cards', state.theory.cards.length, '| logs', state.theory.logs.length)

const del = await act('deleteLog', { id: state.theory.logs[0].id })
console.log('删日志:', del.ok, del.theory.logs.length)
