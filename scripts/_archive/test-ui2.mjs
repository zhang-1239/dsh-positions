const base = 'http://127.0.0.1:51180'
const get = async () => (await fetch(base + '/positions/state')).json()
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const st = await get()
console.log('ui:', JSON.stringify(st.state.ui))

const stock = st.state.stocks.find((s) => (s.records || []).length >= 2)
console.log('测试股票:', stock.name, '| 记录数', stock.records.length)
const before = stock.records.slice(0, 2).map((r) => r.date)
const moved = await act('moveRecord', { name: stock.name, index: 0, dir: 1 })
const after = moved.state.stocks.find((s) => s.name === stock.name).records.slice(0, 2).map((r) => r.date)
console.log('moveRecord:', JSON.stringify(before), '->', JSON.stringify(after))
await act('moveRecord', { name: stock.name, index: 1, dir: -1 })

const ui = await act('setUi', { colorSides: false })
console.log('setUi false:', JSON.stringify(ui.state.ui))
const ui2 = await act('setUi', { colorSides: true })
console.log('setUi true:', JSON.stringify(ui2.state.ui))
