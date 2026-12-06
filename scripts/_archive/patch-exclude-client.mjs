import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) view 保留原始记录
s = s.replace(
  "          const category = resolveCategory(rule, s)\n          const records = calcRecords(s.records, category)",
  "          const category = resolveCategory(rule, s)\n          const rawRecords = s.records\n          const records = calcRecords(s.records, category)"
)
s = s.replace(
  "          return Object.assign({}, s, { records, cumQty, cumInvest, last, mv, category })",
  "          return Object.assign({}, s, { records, rawRecords, cumQty, cumInvest, last, mv, category })"
)

// 2) 操作列加「不参与图表」勾选
const oldOps = `                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')
              )`

if (!s.includes(oldOps)) throw new Error('record ops not found')

const newOps = `                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除'),
                h('label', { style: { marginLeft: 8, fontSize: 11, color: '#667085', whiteSpace: 'nowrap' }, title: '不参与图表计算（做 T 时可临时排除）' },
                  h('input', {
                    type: 'checkbox', style: { verticalAlign: 'middle', marginRight: 3 },
                    checked: r.excluded === true,
                    onChange: () => onToggleExcluded && onToggleExcluded(stock.name, i, !r.excluded)
                  }),
                  '图表')
              )`

s = s.replace(oldOps, newOps)

// 3) Ledger props
s = s.replace(
  "      const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord } = props",
  "      const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord, onToggleExcluded } = props"
)

// 4) Page 传入
s = s.replace(
  "        onMoveRecord: (name, index, dir) => act('moveRecord', { name, index, dir }),",
  "        onMoveRecord: (name, index, dir) => act('moveRecord', { name, index, dir }),\n        onToggleExcluded: (name, index, excluded) => act('toggleExcluded', { name, index, excluded }),"
)

// 5) 图表使用未排除的记录
s = s.replace(
  "        h(ChartSvg, { records: stock.records, primary, compare, type, imported }),",
  "        h(ChartSvg, { records: chartRecords, primary, compare, type, imported }),"
)

s = s.replace(
  "    function ChartModal(props) {\n      const { stock, state, onClose, onPatch } = props",
  "    function ChartModal(props) {\n      const { stock, state, onClose, onPatch } = props\n      const source = (stock.rawRecords || stock.records || [])\n      const chartRecords = calcRecords(source.filter((r) => !r.excluded), stock.category)"
)

writeFileSync(p, s, 'utf8')
console.log('chart exclusion patched')
