const base = 'http://127.0.0.1:53413'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}
const get = async () => (await fetch(base + '/positions/state')).json()

const st = await get()
const stock = st.state.stocks.find((s) => (s.records || []).length > 0)
const index = 0

const on = await act('setRecordColor', { name: stock.name, index, color: '#fee2e2' })
console.log('设颜色:', on.ok, on.state.stocks.find((s) => s.name === stock.name).records[index].color)

const off = await act('setRecordColor', { name: stock.name, index, color: '' })
console.log('清除:', off.ok, JSON.stringify(off.state.stocks.find((s) => s.name === stock.name).records[index].color))

const bad = await act('setRecordColor', { name: stock.name, index, color: 'red' })
console.log('非法颜色被拒:', bad.ok, JSON.stringify(bad.state.stocks.find((s) => s.name === stock.name).records[index].color))
