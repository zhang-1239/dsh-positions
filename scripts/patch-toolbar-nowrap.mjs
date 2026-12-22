import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 工具栏固定单行，不够时横向滚动而不是换行
s = s.replace(
  "        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap' } },",
  "        h('div', { style: { display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8, flexWrap: 'nowrap', overflowX: 'auto', minWidth: 0 } },"
)

// 2) 日期输入框略窄、可收缩
s = s.replace(
  "style: { width: 112 }, value: fromDate",
  "style: { width: 96, minWidth: 62, flexShrink: 1 }, value: fromDate"
)
s = s.replace(
  "style: { width: 112 }, value: toDate",
  "style: { width: 96, minWidth: 62, flexShrink: 1 }, value: toDate"
)

// 3) 最近条数输入框略窄
s = s.replace(
  "type: 'number', className: 'pos-input num', style: { width: 60 }, value: limitText,",
  "type: 'number', className: 'pos-input num', style: { width: 52 }, value: limitText,"
)

// 4) 文案压缩
s = s.replace("}, '清空筛选'),", "}, '清空'),")
s = s.replace("}, grouped.length ? '含已标记行' : '标记为 T 组')", "}, grouped.length ? '含已标记行' : '标记为T组')")

// 5) 右侧按钮成组，保证不被挤散
const oldRight = `          h('span', { style: { marginLeft: 'auto' } }),
          h('button', { className: 'pos-mini', onClick: () => setTgroupOpen(true) }, 'T组分析'),
          h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),
          h('button', {
            className: 'pos-mini',
            onClick: () => onToggleColor && onToggleColor(!colorSides)
          }, colorSides ? '不显示颜色' : '显示颜色')),`

if (!s.includes(oldRight)) throw new Error('right buttons block not found')

const newRight = `          h('div', { style: { marginLeft: 'auto', display: 'flex', gap: 4, flexShrink: 0 } },
            h('button', { className: 'pos-mini', onClick: () => setTgroupOpen(true) }, 'T组分析'),
            h('button', { className: 'pos-mini', onClick: () => onChart && onChart(stock.name) }, '生成图表'),
            h('button', {
              className: 'pos-mini',
              onClick: () => onToggleColor && onToggleColor(!colorSides)
            }, colorSides ? '不显示颜色' : '显示颜色'))),`

s = s.replace(oldRight, newRight)

writeFileSync(p, s, 'utf8')
console.log('ledger toolbar single-line patched')
