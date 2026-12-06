const base = 'http://127.0.0.1:57063'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__重复标记测试__'
await act('addTrade', { name, date: '2026-12-01', time: '10:00:00', side: '买入', price: 10, qty: 100 })
await act('addTrade', { name, date: '2026-12-01', time: '14:00:00', side: '卖出', price: 11, qty: 100 })

const first = await act('setRecordsGroup', { name, indexes: [0, 1], groupId: 'g1', groupLabel: 'T1', chartRule: true })
console.log('首次标记:', first.status, first.body.ok)

const second = await act('setRecordsGroup', { name, indexes: [0, 1], groupId: 'g2', groupLabel: 'T2', chartRule: true })
console.log('重复标记:', second.status, second.body.error)

await act('clearRecordsGroup', { name, indexes: [0, 1] })
const third = await act('setRecordsGroup', { name, indexes: [0, 1], groupId: 'g3', groupLabel: 'T3', chartRule: true })
console.log('清除后重标:', third.status, third.body.ok)

await act('deleteStock', { name })
console.log('清理完成')
