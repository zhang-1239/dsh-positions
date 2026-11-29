const base = 'http://127.0.0.1:53749'
const get = async () => (await fetch(base + '/positions/state')).json()
const act = async (type, payload) => {
  const r = await fetch(base + '/positions/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}

const before = await get()
const groups = Array.from(new Set(before.state.stocks.map((s) => s.group || '')))
const originalOrder = before.state.groupOrder || []
console.log('当前分组:', JSON.stringify(groups), '| groupOrder:', JSON.stringify(originalOrder))

const reversed = groups.slice().reverse()
const set1 = await act('setGroupOrder', { order: reversed })
console.log('setGroupOrder:', set1.ok, JSON.stringify(set1.state.groupOrder))

const target = before.state.stocks.find((s) => (s.group || '') === groups[0]) || before.state.stocks[0]
const m1 = await act('moveStock', { name: target.name, dir: 1 })
console.log('moveStock:', m1.ok, target.name, '→ order', m1.state.stocks.find((s) => s.name === target.name).order)
await act('moveStock', { name: target.name, dir: -1 })

const restore = await act('setGroupOrder', { order: originalOrder })
console.log('恢复分组顺序:', restore.ok, JSON.stringify(restore.state.groupOrder))
