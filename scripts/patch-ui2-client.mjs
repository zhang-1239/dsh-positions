import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) calcRecords 不再按日期排序，按记录顺序
s = s.replace(
  "      return source\n        .slice()\n        .sort((a, b) => String(a.date).localeCompare(String(b.date)))\n        .map((r) => {",
  "      return source\n        .slice()\n        .map((r) => {"
)

// 2) 价格格式化
s = s.replace(
  "    const money = (v) =>",
  "    const fmtPrice = (v) => (Number(v) < 10 ? Number(v).toFixed(3) : Number(v).toFixed(2))\n    const money = (v) =>"
)

// 3) 主表价格用 3 位
s = s.replace(
  "        case 'price': return s.last ? s.last.price.toFixed(2) : '—'",
  "        case 'price': return s.last ? fmtPrice(s.last.price) : '—'"
)

// 4) Ledger 接收颜色/移动 props
s = s.replace(
  "      const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart } = props",
  "      const { stock, category, savedRows, onSave, onDeleteRecord, customColumns, onSetField, onChart, colorSides, onToggleColor, onMoveRecord } = props"
)

// 5) 标题行加颜色开关
const oldHeader = `        h('div', { className: 'pos-muted', style: { fontSize: 12, marginBottom: 8 } }, '历史记录 + 测算'),`

if (!s.includes(oldHeader)) throw new Error('ledger header not found')

const newHeader = `        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '历史记录 + 测算'),
          h('button', {
            className: 'pos-mini', style: { marginLeft: 'auto' },
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

s = s.replace(oldHeader, newHeader)

// 6) 方向背景色
const oldSide = `              h('td', null, r.side),`

if (!s.includes(oldSide)) throw new Error('ledger side cell not found')

const newSide = `              h('td', null, h('span', {
                className: colorSides && (r.side === '买入' || r.side === '卖出')
                  ? 'pos-side ' + (r.side === '买入' ? 'buy' : 'sell')
                  : ''
              }, r.side)),`

s = s.replace(oldSide, newSide)

// 7) 价格 3 位
s = s.replace(
  "              h('td', null, r.side === '分红' || r.side === '红利税' ? '—' : r.price.toFixed(2)),",
  "              h('td', null, r.side === '分红' || r.side === '红利税' ? '—' : fmtPrice(r.price)),"
)

// 8) 删除前加 ↑↓
const oldDelete = `                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

if (!s.includes(oldDelete)) throw new Error('record delete button not found')

const newDelete = `                onMoveRecord ? h('button', { className: 'pos-link', style: { marginLeft: 6 }, onClick: () => onMoveRecord(stock.name, i, -1) }, '↑') : null,
                onMoveRecord ? h('button', { className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, 1) }, '↓') : null,
                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

s = s.replace(oldDelete, newDelete)

// 9) CSS
s = s.replace(
  '.pos-up { color:#b42318; }',
  '.pos-side { padding:2px 8px; border-radius:4px; }\n.pos-side.buy { background:#fee2e2; }\n.pos-side.sell { background:#d1fae5; }\n.pos-up { color:#b42318; }'
)

// 10) ledgerProps 传 props
s = s.replace(
  "        onChart: (name) => setChartFor(name),",
  "        onChart: (name) => setChartFor(name),\n        colorSides: state.ui ? state.ui.colorSides !== false : true,\n        onToggleColor: (on) => act('setUi', { colorSides: on }),\n        onMoveRecord: (name, index, dir) => act('moveRecord', { name, index, dir }),"
)

writeFileSync(p, s, 'utf8')
console.log('client ui features patched')
