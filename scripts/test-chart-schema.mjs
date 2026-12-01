const base = 'http://127.0.0.1:51214'
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const saved = await act('setChart', {
  name: '三花智控',
  chart: { primary: 'cost', primaryType: 'line', secondary: 'cumQty', secondaryType: 'bar' }
})
console.log('新配置:', JSON.stringify(saved.state.charts['三花智控']))

const bad = await act('setChart', {
  name: '三花智控',
  chart: { primary: 'x', primaryType: 'pie', secondary: 'y', secondaryType: 'z' }
})
console.log('非法值回退:', JSON.stringify(bad.state.charts['三花智控']))
