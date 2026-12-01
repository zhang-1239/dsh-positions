import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 状态
const oldState = `      const [rows, setRows] = useState(() => (savedRows || []).map((r) => Object.assign({}, r)))`
if (!s.includes(oldState)) throw new Error('ledger state not found')
s = s.replace(oldState, oldState + `\n      const [editing, setEditing] = useState(-1)\n      const [draft, setDraft] = useState({})`)

// 2) props
s = s.replace(
  "const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord, onToggleExcluded } = props",
  "const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord, onToggleExcluded, onUpdateRecord } = props"
)

// 3) 替换记录行渲染
const startMarker = "            stock.records.map((r, i) => h('tr', { key: 'h' + i },"
const start = s.indexOf(startMarker)
if (start < 0) throw new Error('record rows start not found')
const endMarker = "            )),\n\n            rows.map((row, i) => {"
const end = s.indexOf(endMarker, start)
if (end < 0) throw new Error('record rows end not found')

const block = `            stock.records.map((r, i) => {
              const isEdit = editing === i
              const dividend = r.side === '分红' || r.side === '红利税'
              return h('tr', { key: 'h' + i, onDoubleClick: () => { if (!isEdit) { setEditing(i); setDraft(Object.assign({}, r)) } } },
                h('td', null, isEdit
                  ? h('input', { type: 'date', className: 'pos-cell-input', style: { width: 120 }, value: draft.date || '', onChange: (e) => setDraft(Object.assign({}, draft, { date: e.target.value })) })
                  : r.date),
                h('td', null, isEdit
                  ? h('select', { className: 'pos-import-select', value: draft.side, onChange: (e) => setDraft(Object.assign({}, draft, { side: e.target.value })) },
                      h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'),
                      h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税'))
                  : h('span', {
                      className: colorSides && (r.side === '买入' || r.side === '卖出')
                        ? 'pos-side ' + (r.side === '买入' ? 'buy' : 'sell')
                        : ''
                    }, r.side)),
                h('td', null, isEdit
                  ? (dividend
                      ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, placeholder: '金额', value: draft.amount != null ? draft.amount : '', onChange: (e) => setDraft(Object.assign({}, draft, { amount: e.target.value })) })
                      : h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: draft.price, onChange: (e) => setDraft(Object.assign({}, draft, { price: e.target.value })) }))
                  : (dividend ? '—' : fmtPrice(r.price))),
                h('td', null, isEdit
                  ? (dividend ? '—' : h('input', { type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: draft.qty, onChange: (e) => setDraft(Object.assign({}, draft, { qty: e.target.value })) }))
                  : (dividend ? '—' : r.qty)),
                h('td', null, isEdit && !dividend
                  ? h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, placeholder: '费用', value: draft.feeOverride != null ? draft.feeOverride : '', onChange: (e) => setDraft(Object.assign({}, draft, { feeOverride: e.target.value })) })
                  : r.fee.toFixed(2)),
                h('td', null, r.net.toFixed(2)),
                h('td', null, r.cumQty),
                h('td', null, r.cumInvest.toFixed(2)),
                h('td', null, r.cost === null ? '—' : r.cost.toFixed(3)),
                h('td', null, h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交')),
                h('td', null, isEdit
                  ? [
                      h('button', { key: 's', className: 'pos-link', onClick: () => { onUpdateRecord && onUpdateRecord(stock.name, i, draft); setEditing(-1) } }, '保存'),
                      h('button', { key: 'c', className: 'pos-link', onClick: () => setEditing(-1) }, '取消')
                    ]
                  : [
                      h('button', { key: 'e', className: 'pos-link', onClick: () => { setEditing(i); setDraft(Object.assign({}, r)) } }, '编辑'),
                      onMoveRecord ? h('button', { key: 'u', className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, -1) }, '↑') : null,
                      onMoveRecord ? h('button', { key: 'd', className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, 1) }, '↓') : null,
                      h('button', { key: 'x', className: 'pos-link danger', onClick: () => onDeleteRecord(stock.name, r) }, '删除'),
                      h('button', {
                        key: 't',
                        className: 'pos-toggle' + (r.excluded ? ' on' : ''),
                        title: '切换是否参与图表计算',
                        onClick: () => onToggleExcluded && onToggleExcluded(stock.name, i, !r.excluded)
                      }, r.excluded ? '未计入图表' : '计入图表')
                    ])
              )
            })`

s = s.slice(0, start) + block + s.slice(end + "            ))".length)

// 4) CSS
if (!s.includes('.pos-side.buy')) throw new Error('side css missing')
s = s.replace(
  '.pos-side.buy { background:#fee2e2; }',
  '.pos-side.buy { background:#fee2e2; }\n.pos-toggle { background:#fff; color:#1f2937; border:1px solid #dde3ee; border-radius:6px; padding:2px 8px; font-size:11px; cursor:pointer; margin-left:6px; }\n.pos-toggle:hover { border-color:#2457d6; color:#2457d6; }\n.pos-toggle.on { background:#2457d6; color:#fff; border-color:#2457d6; }'
)

// 5) Page 传入 onUpdateRecord
s = s.replace(
  "        onToggleExcluded: (name, index, excluded) => act('toggleExcluded', { name, index, excluded }),",
  "        onToggleExcluded: (name, index, excluded) => act('toggleExcluded', { name, index, excluded }),\n        onUpdateRecord: (name, index, patch) => act('updateRecord', { name, index, patch }),"
)

writeFileSync(p, s, 'utf8')
console.log('edit mode + toggle chip patched')
