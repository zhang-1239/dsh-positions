const base = 'http://127.0.0.1:55731'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__组颜色测试__'
await act('addTrade', { name, date: '2026-12-01', time: '10:00:00', side: '买入', price: 10, qty: 100 })
await act('addTrade', { name, date: '2026-12-01', time: '14:00:00', side: '卖出', price: 11, qty: 100 })
await act('addTrade', { name, date: '2026-12-02', time: '10:00:00', side: '买入', price: 9, qty: 100 })

await act('setRecordsGroup', { name, indexes: [0, 1], groupId: 'g1', groupLabel: 'T1', chartRule: true })
const grouped = await act('setGroupColor', { name, groupLabel: 'T1', color: '#fee2e2' })
const recs = grouped.body.state.stocks.find((s) => s.name === name).records
console.log('组色:', recs.map((r) => (r.groupLabel || '-') + ':' + (r.color || 'none')).join(' | '))

await act('deleteStock', { name })
console.log('清理完成')
