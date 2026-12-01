const base = 'http://127.0.0.1:53413'
const get = async () => (await fetch(base + '/positions/state')).json()
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const before = await get()
console.log('ui before:', JSON.stringify(before.state.ui))

const a = await act('setUi', { ledgerLimit: 30 })
console.log('设 30 条:', JSON.stringify(a.state.ui))

const b = await act('setUi', { colorSides: false })
console.log('只改颜色关，条数保留:', JSON.stringify(b.state.ui))

const c = await act('setUi', { colorSides: true, ledgerLimit: 50 })
console.log('恢复默认:', JSON.stringify(c.state.ui))
