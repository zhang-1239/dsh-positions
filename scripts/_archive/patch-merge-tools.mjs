import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldHeader = `        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '历史记录 + 测算'),
          h('button', { className: 'pos-mini', style: { marginLeft: 'auto' }, onClick: () => onChart && onChart(stock.name) }, '生成图表'),
          h('button', {
            className: 'pos-mini',
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

if (!s.includes(oldHeader)) throw new Error('ledger header not found')

const newHeader = `        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap' } },
          h('span', { className: 'pos-muted', style: { fontSize: 12, marginRight: 4 } }, '历史记录 + 测算'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '最近'),
          h('input', {
            type: 'number', min: 10, max: 500, className: 'pos-input num', style: { width: 60 }, value: limit,
            onChange: (e) => setLimit(Math.max(10, Math.min(500, Number(e.target.value) || 50))),
            onBlur: () => onSetLedgerLimit && onSetLedgerLimit(limit)
          }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '条'),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 112 }, value: fromDate, onChange: (e) => setFromDate(e.target.value) }),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '~'),
          h('input', { type: 'date', className: 'pos-cell-input', style: { width: 112 }, value: toDate, onChange: (e) => setToDate(e.target.value) }),
          h('select', { className: 'pos-import-select', value: sideFilter, onChange: (e) => setSideFilter(e.target.value) },
            h('option', { value: 'all' }, '全部方向'),
            h('option', { value: '买入' }, '买入'),
            h('option', { value: '卖出' }, '卖出'),
            h('option', { value: '分红' }, '分红'),
            h('option', { value: '红利税' }, '红利税')),
          h('button', { className: 'pos-mini', onClick: () => { setFromDate(''); setToDate(''); setSideFilter('all') } }, '清空筛选'),
          hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => setLimit(limit + 50) }, '加载更早') : null,
          hiddenCount > 0 ? h('button', { className: 'pos-mini', onClick: () => setLimit(filtered.length) }, '全部') : null,
          h('span', { style: { marginLeft: 'auto' } }),
          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),
          h('button', {
            className: 'pos-mini',
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

s = s.replace(oldHeader, newHeader)

// 删除原来的独立工具条
const toolsStart = s.indexOf("        h('div', { className: 'pos-ledger-tools' },")
const toolsEnd = s.indexOf("        h('table', { className: 'pos-list' },", toolsStart)
if (toolsStart < 0 || toolsEnd < 0) throw new Error('tools block not found')
s = s.slice(0, toolsStart) + s.slice(toolsEnd)

writeFileSync(p, s, 'utf8')
console.log('ledger tools merged into header row')
