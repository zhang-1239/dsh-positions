import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 分组与组内排序
const oldGroups = `        groups.forEach((g) => { g.pos = totalMv > 0 ? (g.mv / totalMv) * 100 : null })`

if (!s.includes(oldGroups)) throw new Error('groups pos line not found')

const newGroups = `        const groupOrder = state.groupOrder || []
        groups.sort((a, b) => {
          const ia = groupOrder.indexOf(a.name)
          const ib = groupOrder.indexOf(b.name)
          return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib)
        })
        groups.forEach((g) => {
          g.stocks.sort((a, b) => (a.order || 0) - (b.order || 0))
          g.pos = totalMv > 0 ? (g.mv / totalMv) * 100 : null
        })`

s = s.replace(oldGroups, newGroups)

// 2) GroupModal props
const oldProps = `        groupOpen ? h(GroupModal, {
          stocks: view.stocks,
          categories: rule.categories || [],
          onVariant: (name, variant) => act('setVariant', { name, variant }),
          onClose: () => setGroupOpen(false),
          onSave: saveGroups
        }) : null,`

if (!s.includes(oldProps)) throw new Error('GroupModal render not found')

const newProps = `        groupOpen ? h(GroupModal, {
          stocks: view.stocks,
          groupNames: Array.from(new Set(view.stocks.map((s) => s.group || ''))),
          groupOrder: state.groupOrder || [],
          categories: rule.categories || [],
          onVariant: (name, variant) => act('setVariant', { name, variant }),
          onMoveGroup: (order) => act('setGroupOrder', { order }),
          onMoveStock: (name, dir) => act('moveStock', { name, dir }),
          onClose: () => setGroupOpen(false),
          onSave: saveGroups
        }) : null,`

s = s.replace(oldProps, newProps)

// 3) 批量操作条
const oldTableWrap = `          h('div', { className: 'pos-table-wrap' },`

if (!s.includes(oldTableWrap)) throw new Error('table wrap not found')

const newTableWrap = `          selected.length
            ? h('div', { className: 'pos-bulk' },
                h('span', null, '已选 ' + selected.length + ' 只'),
                h('button', { className: 'pos-btn', style: { color: '#b42318', borderColor: '#fecdca' }, onClick: removeSelected }, '删除所选'),
                h('button', { className: 'pos-btn', onClick: () => setSelected([]) }, '取消'))
            : null,

          h('div', { className: 'pos-table-wrap' },`

s = s.replace(oldTableWrap, newTableWrap)

// 4) CSS
s = s.replace(
  '.pos-filters { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:12px; }',
  '.pos-bulk { display:flex; align-items:center; gap:10px; padding:8px 12px; margin-bottom:10px; background:#fff7f5; border:1px solid #fecdca; border-radius:10px; font-size:12px; color:#b42318; }\n.pos-filters { display:flex; gap:12px; flex-wrap:wrap; margin-bottom:12px; }'
)

writeFileSync(p, s, 'utf8')
console.log('ordering render + bulk bar patched')
