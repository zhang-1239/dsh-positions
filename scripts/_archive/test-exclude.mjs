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
const index = (stock.records || []).length - 1
console.log('股票:', stock.name, '| 记录数', stock.records.length, '| index', index)

const on = await act('toggleExcluded', { name: stock.name, index, excluded: true })
console.log('标记排除:', on.ok, on.state.stocks.find((s) => s.name === stock.name).records[index].excluded)

const off = await act('toggleExcluded', { name: stock.name, index, excluded: false })
console.log('取消排除:', off.ok, off.state.stocks.find((s) => s.name === stock.name).records[index].excluded)
