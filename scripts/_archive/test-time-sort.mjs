const base = 'http://127.0.0.1:52304'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const name = '__时间测试__'
await act('addTrade', { name, date: '2026-12-03', time: '14:44:51', side: '卖出', price: 10, qty: 100 })
await act('addTrade', { name, date: '2026-12-03', time: '09:31:02', side: '买入', price: 9, qty: 100 })
await act('addTrade', { name, date: '2026-12-03', time: '13:15:53', side: '买入', price: 9.5, qty: 100 })

const sorted = await act('sortRecords', { name })
const recs = sorted.state.stocks.find((s) => s.name === name).records
console.log('排序后:', recs.map((r) => r.time + ' ' + r.side).join(' | '))

const del = await act('deleteStock', { name })
console.log('清理:', del.ok)
