const base = 'http://127.0.0.1:53978'

const get = async (p) => (await fetch(base + p)).json()
const act = async (p, type, payload) => {
  const r = await fetch(base + p, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return r.json()
}

console.log('初始理论库:', JSON.stringify(await get('/theory/state')).slice(0, 120))

const saved = await act('/theory/action', 'saveTheory', {
  item: {
    type: 'strategy',
    title: '量比分类',
    body: '量比小于 0.8 为缩量，0.8~1.5 正常，大于 1.5 放量。',
    tags: ['量比', '情绪'],
    inputs: [{ key: 'lb', label: '量比', kind: 'number', unit: '' }],
    rules: [
      { when: [{ key: 'lb', op: '<', value: 0.8 }], output: '缩量' },
      { when: [{ key: 'lb', op: '>=', value: 0.8 }, { key: 'lb', op: '<', value: 1.5 }], output: '正常' }
    ],
    otherwise: '放量'
  }
})
console.log('保存策略:', saved.ok, saved.theory.items.length, '条')
const id = saved.theory.items[0].id

const val = await act('/theory/action', 'setValue', { strategyId: id, stock: '宝信软件', key: 'lb', value: 0.72 })
console.log('填值:', val.ok, JSON.stringify(val.theory.values[id]['宝信软件']))

const pos = await get('/positions/state')
console.log('持仓数据未受影响:', pos.ok, pos.state.stocks.length, '只')
