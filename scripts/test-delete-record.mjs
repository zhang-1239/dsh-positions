const base = 'http://127.0.0.1:57706'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return { status: r.status, body: await r.json() }
}

const name = '__删除测试__'
await act('addTrade', { name, date: '2026-11-27', time: '11:44:00', side: '红利税', amount: 26 })
await act('addTrade', { name, date: '2026-11-27', time: '11:44:00', side: '红利税', amount: 10.4 })
await act('addTrade', { name, date: '2026-11-24', time: '14:26:00', side: '卖出', price: 12.65, qty: 1800 })
await act('addTrade', { name, date: '2026-11-24', time: '14:26:00', side: '卖出', price: 12.65, qty: 1800 })

const st = (await (await fetch(base + '/positions/state')).json()).state.stocks.find((s) => s.name === name)
console.log('before:', st.records.map((r, i) => i + ':' + r.side + (r.amount != null ? ':' + r.amount : ':' + r.price + 'x' + r.qty)).join(' | '))

// 删第 2 条（红利税 10.4），带索引 + match
const del1 = await act('deleteRecord', { name, index: 1, match: { date: '2026-11-27', time: '11:44:00', side: '红利税', amount: 10.4 } })
const st1 = del1.body.state.stocks.find((s) => s.name === name)
console.log('删红利税 10.4:', del1.status, del1.body.ok, '| 剩:', st1.records.map((r) => r.side + (r.amount != null ? ':' + r.amount : ':' + r.price)).join(' | '))

// 不带索引，只带 match 删红利税 26
const del2 = await act('deleteRecord', { name, match: { date: '2026-11-27', time: '11:44:00', side: '红利税', amount: 26 } })
const st2 = del2.body.state.stocks.find((s) => s.name === name)
console.log('删红利税 26:', del2.status, del2.body.ok, '| 剩:', st2.records.map((r) => r.side + ':' + r.price).join(' | '))

// 删重复卖出的其中一条
const del3 = await act('deleteRecord', { name, index: 1, match: { date: '2026-11-24', time: '14:26:00', side: '卖出', price: 12.65, qty: 1800 } })
const st3 = del3.body.state.stocks.find((s) => s.name === name)
console.log('删重复卖出:', del3.status, del3.body.ok, '| 剩:', st3.records.length)

await act('deleteStock', { name })
console.log('清理完成')
