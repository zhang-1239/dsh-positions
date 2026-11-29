import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 操作列去掉「展开」
const oldOps = `        s.archived ? null : h('button', { className: 'pos-link', onClick: (e) => { e.stopPropagation(); setExpanded(expanded === s.name ? '' : s.name) } }, expanded === s.name ? '收起' : '展开'),`
if (!s.includes(oldOps)) throw new Error('expand button not found')
s = s.replace(oldOps, '')

// 2) 数据 → 数据互通
s = s.replace(
  "h('button', { className: 'pos-btn', onClick: () => setDataOpen(true) }, '数据')",
  "h('button', { className: 'pos-btn', onClick: () => setDataOpen(true) }, '数据互通')"
)

// 3) 历史类型：纯文本
const oldChip = `                h('span', { className: 'pos-chip', style: { height: 22, fontSize: 11 } },
                  r.side === '分红' ? '分红' : (r.side === '红利税' ? '红利税' : '实际成交')),
                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

if (!s.includes(oldChip)) throw new Error('ledger chip not found')

const newChip = `                h('span', { className: 'pos-muted', style: { fontSize: 12 } },
                  r.side === '分红' ? '分红' : (r.side === '红利税' ? '红利税' : '实际成交')),
                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

s = s.replace(oldChip, newChip)

// 4) 行首复选框
const oldStockCell = `                      columns.map((col) => {
                        if (col.key === 'note') {`

if (!s.includes(oldStockCell)) throw new Error('stock cell mapping not found')

// 在股票列渲染时插入 checkbox：找到 cellValue 的 td
const oldTd = `                        return h('td', { key: col.key }, cellValue(s, col.key))`

if (!s.includes(oldTd)) throw new Error('td cellValue not found')

const newTd = `                        if (col.key === 'stock') {
                          return h('td', { key: col.key },
                            h('input', {
                              type: 'checkbox', checked: selected.includes(s.name),
                              style: { marginRight: 6, verticalAlign: 'middle' },
                              onClick: (e) => e.stopPropagation(),
                              onChange: () => toggleSelect(s.name)
                            }),
                            s.name)
                        }
                        return h('td', { key: col.key }, cellValue(s, col.key))`

s = s.replace(oldTd, newTd)

// 5) selected 状态 + toggle
s = s.replace(
  "      const [dataOpen, setDataOpen] = useState(false)",
  "      const [dataOpen, setDataOpen] = useState(false)\n      const [selected, setSelected] = useState([])\n      const toggleSelect = (name) => setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : prev.concat([name])))\n      const removeSelected = () => {\n        if (!selected.length) return\n        if (!window.confirm('删除选中的 ' + selected.length + ' 只股票及其全部成交？不可恢复。')) return\n        selected.forEach((name) => act('deleteStock', { name }))\n        setSelected([])\n      }"
)

writeFileSync(p, s, 'utf8')
console.log('ops/label/checkbox patched')
