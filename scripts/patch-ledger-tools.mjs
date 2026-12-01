import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) props
s = s.replace(
  "onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor } = props",
  "onMoveRecord, onToggleExcluded, onUpdateRecord, onSetRecordColor, ledgerLimit, onSetLedgerLimit } = props"
)

// 2) 状态与筛选
const anchor = "      const [editing, setEditing] = useState(-1)"
if (!s.includes(anchor)) throw new Error('editing state not found')

const stateBlock = `      const [limit, setLimit] = useState(() => Math.max(10, Math.min(500, Number(ledgerLimit) || 50)))
      const [fromDate, setFromDate] = useState('')
      const [toDate, setToDate] = useState('')
      const [sideFilter, setSideFilter] = useState('all')
      const indexed = useMemo(() => stock.records.map((r, i) => ({ r, i })), [stock.records])
      const filtered = useMemo(() => indexed.filter(({ r }) =>
        (!fromDate || r.date >= fromDate) &&
        (!toDate || r.date <= toDate) &&
        (sideFilter === 'all' || r.side === sideFilter)
      ), [indexed, fromDate, toDate, sideFilter])
      const visible = useMemo(() => filtered.slice(Math.max(0, filtered.length - limit)), [filtered, limit])
      const hiddenCount = filtered.length - visible.length
` + anchor

s = s.replace(anchor, stateBlock, 1)

// 3) 数据源换成 visible
s = s.replace(
  "            stock.records.map((r, i) => {",
  "            visible.map(({ r, i }) => {"
)

// 4) 工具条 + 表格前插入
const oldTableStart = "        h('table', { className: 'pos-list' },"
if (!s.includes(oldTableStart)) throw new Error('ledger table not found')

const tools = `        h('div', { className: 'pos-ledger-tools' },
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '显示最近'),
          h('input', {
            type: 'number', min: 10, max: 500, className: 'pos-input num', style: { width: 64 }, value: limit,
            onChange: (e) => setLimit(Math.max(10, Math.min(500, Number(e.target.value) || 50))),
            onBlur: () => onSetLedgerLimit && onSetLedgerLimit(limit)
          }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '条'),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 118 }, value: fromDate, onChange: (e) => setFromDate(e.target.value) }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '~'),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 118 }, value: toDate, onChange: (e) => setToDate(e.target.value) }),
          h('select', { className: 'pos-import-select', value: sideFilter, onChange: (e) => setSideFilter(e.target.value) },
            h('option', { value: 'all' }, '全部方向'),
            h('option', { value: '买入' }, '买入'),
            h('option', { value: '卖出' }, '卖出'),
            h('option', { value: '分红' }, '分红'),
            h('option', { value: '红利税' }, '红利税')),
          h('button', { className: 'pos-mini', onClick: () => { setFromDate(''); setToDate(''); setSideFilter('all') } }, '清空筛选'),
          hiddenCount > 0 ? h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => setLimit(limit + 50) }, '加载更早') : null,
          hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => setLimit(filtered.length) }, '显示全部 ' + filtered.length + ' 条') : null
        ),

        h('table', { className: 'pos-list' },`

s = s.replace(oldTableStart, tools)

// 5) Page 传入
s = s.replace(
  "        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),",
  "        onSetRecordColor: (name, index, color) => act('setRecordColor', { name, index, color }),\n        ledgerLimit: state.ui ? state.ui.ledgerLimit : 50,\n        onSetLedgerLimit: (n) => act('setUi', { ledgerLimit: n }),"
)

// 6) CSS：表头固定 + 工具条
s = s.replace(
  '.pos-ctx-mask { position:fixed; inset:0; z-index:80; }',
  '.pos-ctx-mask { position:fixed; inset:0; z-index:80; }\n.pos-ledger-tools { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-bottom:6px; }\n.pos-list thead th { position:sticky; top:0; z-index:2; background:#f8fafc; }'
)

writeFileSync(p, s, 'utf8')
console.log('ledger tools + sticky header patched')
