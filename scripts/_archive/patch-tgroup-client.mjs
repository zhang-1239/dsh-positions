import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 计算记录带分组
s = s.replace(
  "              amount, excluded: r.excluded === true, color: r.color || '', feeFromImport: true",
  "              amount, excluded: r.excluded === true, color: r.color || '', groupId: r.groupId || '', groupLabel: r.groupLabel || '', feeFromImport: true"
)
s = s.replace(
  "            excluded: r.excluded === true,\n            color: r.color || '',\n            feeFromImport: r.feeOverride !== undefined",
  "            excluded: r.excluded === true,\n            color: r.color || '',\n            groupId: r.groupId || '',\n            groupLabel: r.groupLabel || '',\n            feeFromImport: r.feeOverride !== undefined"
)

// 2) 多选状态
s = s.replace(
  "      const [activeRow, setActiveRow] = useState(-1)",
  "      const [selectedRows, setSelectedRows] = useState([])"
)

// 3) 左键切换多选
const oldClick = `                onClick: (e) => {
                  if (e.target.closest('button, input, select, label, a')) return
                  setActiveRow(activeRow === i ? -1 : i)
                },`
if (!s.includes(oldClick)) throw new Error('row click handler not found')

const newClick = `                onClick: (e) => {
                  if (e.target.closest('button, input, select, label, a')) return
                  setSelectedRows((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : prev.concat([i])))
                },`

s = s.replace(oldClick, newClick)

// 4) 高亮条件
s = s.replace(
  "                className: ((menu && menu.index === i) || activeRow === i ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),",
  "                className: ((menu && menu.index === i) || selectedRows.includes(i) ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),"
)

// 5) 类型列显示 T 标签
s = s.replace(
  "                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交'),",
  `                r.groupLabel ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 6, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309' } }, r.groupLabel) : null,
                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交'),`
)

// 6) 选择工具条：放在标题行里（生成图表按钮前）
const oldToolsAnchor = `          h('span', { style: { marginLeft: 'auto' } }),
          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),`

if (!s.includes(oldToolsAnchor)) throw new Error('header tools anchor not found')

const newTools = `          selectedRows.length
            ? h('span', { className: 'pos-chip', style: { height: 24 } }, '已选 ' + selectedRows.length + ' 行')
            : null,
          selectedRows.length
            ? h('button', {
                className: 'pos-mini',
                onClick: async () => {
                  const existing = stock.records
                    .map((r) => String(r.groupLabel || '').trim())
                    .filter((x) => /^T\\d+$/.test(x))
                    .map((x) => Number(x.slice(1)))
                  const next = (existing.length ? Math.max.apply(null, existing) : 0) + 1
                  await onMarkGroup(stock.name, selectedRows, 'T' + next)
                  setSelectedRows([])
                }
              }, '标记为 T 组')
            : null,
          selectedRows.length
            ? h('button', {
                className: 'pos-mini',
                onClick: async () => { await onClearGroup(stock.name, selectedRows); setSelectedRows([]) }
              }, '清除分组')
            : null,
          selectedRows.length
            ? h('button', { className: 'pos-mini', onClick: () => setSelectedRows([]) }, '取消选择')
            : null,
          h('span', { style: { marginLeft: 'auto' } }),
          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),`

s = s.replace(oldToolsAnchor, newTools)

// 7) Ledger props
s = s.replace(
  "onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor, ledgerLimit, onSetLedgerLimit } = props",
  "onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor, ledgerLimit, onSetLedgerLimit, onMarkGroup, onClearGroup } = props"
)

// 8) Page 传入
s = s.replace(
  "        ledgerLimit: state.ui ? state.ui.ledgerLimit : 50,",
  "        ledgerLimit: state.ui ? state.ui.ledgerLimit : 50,\n        onMarkGroup: (name, indexes, label) => act('setRecordsGroup', { name, indexes, groupId: 'g' + Date.now(), groupLabel: label, chartRule: true }),\n        onClearGroup: (name, indexes) => act('clearRecordsGroup', { name, indexes }),"
)

writeFileSync(p, s, 'utf8')
console.log('T group selection patched')
