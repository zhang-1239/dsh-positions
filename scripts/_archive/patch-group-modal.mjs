import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const start = s.indexOf('    function GroupModal(props) {')
const end = s.indexOf('    /* -------------------------------------------------------- 表头管理 */')
if (start < 0 || end < 0) throw new Error('GroupModal block not found')

const modal = `    function GroupModal(props) {
      const { stocks, groupNames, groupOrder, categories, onVariant, onMoveGroup, onMoveStock, onClose, onSave } = props
      const [activeGroup, setActiveGroup] = useState(groupNames[0] || '')
      const [draft, setDraft] = useState(() => {
        const map = {}
        stocks.forEach((s) => { map[s.name] = { group: s.group || '', price: s.price ?? '', dayPnl: s.dayPnl ?? '' } })
        return map
      })

      const label = (g) => g || '未分组'
      const groups = groupNames.slice().sort((a, b) => {
        const ia = groupOrder.indexOf(a)
        const ib = groupOrder.indexOf(b)
        return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib)
      })
      const moveGroup = (name, dir) => {
        const list = groups.slice()
        const i = list.indexOf(name)
        const j = i + dir
        if (i < 0 || j < 0 || j >= list.length) return
        const tmp = list[i]
        list[i] = list[j]
        list[j] = tmp
        onMoveGroup(list)
      }
      const members = stocks.filter((s) => (s.group || '') === activeGroup).sort((a, b) => (a.order || 0) - (b.order || 0))

      return h(Modal, { title: '分组管理', onClose, maxWidth: 820 },
        h('p', { className: 'pos-sub', style: { marginTop: 0 } }, '上面调整分组顺序，下面调整组内个股顺序；再往下可以改组名、现价、当日盈亏。'),

        h('div', { className: 'pos-filter-head' }, h('span', null, '分组顺序')),
        h('div', { style: { marginBottom: 14 } },
          groups.map((g) => h('div', { key: g, className: 'pos-col-row' },
            h('span', { className: 'label' }, label(g)),
            h('button', { className: 'pos-mini', disabled: groups.indexOf(g) === 0, onClick: () => moveGroup(g, -1) }, '↑'),
            h('button', { className: 'pos-mini', disabled: groups.indexOf(g) === groups.length - 1, onClick: () => moveGroup(g, 1) }, '↓')
          ))
        ),

        h('div', { className: 'pos-filter-head' }, h('span', null, '组内顺序')),
        h('div', { className: 'pos-chips', style: { marginBottom: 8 } },
          groups.map((g) => h('button', {
            key: g, className: 'pos-chip',
            style: g === activeGroup ? { borderColor: '#2457d6', color: '#2457d6', background: '#f2f6ff' } : undefined,
            onClick: () => setActiveGroup(g)
          }, label(g)))
        ),
        h('div', { style: { marginBottom: 16 } },
          members.length === 0
            ? h('div', { className: 'pos-muted', style: { fontSize: 12 } }, '这一组没有股票')
            : members.map((s) => h('div', { key: s.name, className: 'pos-col-row' },
                h('span', { className: 'label' }, s.name),
                h('button', { className: 'pos-mini', disabled: members.indexOf(s) === 0, onClick: () => onMoveStock(s.name, -1) }, '↑'),
                h('button', { className: 'pos-mini', disabled: members.indexOf(s) === members.length - 1, onClick: () => onMoveStock(s.name, 1) }, '↓')
              ))
        ),

        h('div', { className: 'pos-filter-head' }, h('span', null, '编辑分组 / 现价 / 当日盈亏')),
        stocks.map((s) => h('div', { key: s.name, className: 'pos-grow' },
          h('span', { className: 'name' }, s.name),
          h('select', {
            className: 'pos-input', style: { width: 100 },
            value: s.variant || '',
            onChange: (e) => onVariant(s.name, e.target.value)
          },
            h('option', { value: '' }, '默认品种'),
            (categories || []).map((c) => h('option', { key: c.id, value: c.id }, c.name))
          ),
          h('input', { className: 'pos-input', list: 'pos-group-options', placeholder: '组名（可空）', value: draft[s.name].group,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { group: e.target.value }) })) }),
          h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '现价', value: draft[s.name].price,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { price: e.target.value }) })) }),
          h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '当日盈亏', value: draft[s.name].dayPnl,
            onChange: (e) => setDraft(Object.assign({}, draft, { [s.name]: Object.assign({}, draft[s.name], { dayPnl: e.target.value }) })) })
        )),

        h('datalist', { id: 'pos-group-options' },
          Array.from(new Set(stocks.map((s) => s.group).filter(Boolean))).map((g) => h('option', { key: g, value: g }))
        ),

        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 } },
          h('button', { className: 'pos-btn', onClick: onClose }, '取消'),
          h('button', { className: 'pos-btn primary', onClick: () => onSave(draft) }, '保存分组')
        )
      )
    }

`

s = s.slice(0, start) + modal + s.slice(end)
writeFileSync(p, s, 'utf8')
console.log('GroupModal rewritten')
