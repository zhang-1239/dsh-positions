const base = 'http://127.0.0.1:64820'
const get = async () => (await fetch(base + '/positions/state')).json()
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const st = await get()
const stock = st.state.stocks.find((s) => (s.records || []).length >= 2)
const index = 0
const before = stock.records[index]
console.log('改前:', JSON.stringify(before))

const res = await act('updateRecord', { name: stock.name, index, patch: { price: '99.99' } })
const after = res.state.stocks.find((s) => s.name === stock.name).records[index]
console.log('改后:', JSON.stringify(after))

await act('updateRecord', { name: stock.name, index, patch: { price: before.price } })
console.log('已还原:', JSON.stringify((await get()).state.stocks.find((s) => s.name === stock.name).records[index]))
