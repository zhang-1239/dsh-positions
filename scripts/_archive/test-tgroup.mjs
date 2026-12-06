const base = 'http://127.0.0.1:54962'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const name = '__T组测试__'
await act('addTrade', { name, date: '2026-12-01', time: '10:00:00', side: '买入', price: 34.85, qty: 200 })
await act('addTrade', { name, date: '2026-12-01', time: '14:00:00', side: '卖出', price: 35.15, qty: 200 })

const marked = await act('setRecordsGroup', { name, indexes: [0, 1], groupId: 'gtest', groupLabel: 'T1', chartRule: true })
const recs = marked.state.stocks.find((s) => s.name === name).records
console.log('标记后:', JSON.stringify(recs.map((r) => ({ side: r.side, group: r.groupLabel, excluded: r.excluded }))))

const cleared = await act('clearRecordsGroup', { name, indexes: [0, 1] })
const recs2 = cleared.state.stocks.find((s) => s.name === name).records
console.log('清除后:', JSON.stringify(recs2.map((r) => ({ group: r.groupLabel, excluded: r.excluded }))))

await act('deleteStock', { name })
console.log('清理完成')
