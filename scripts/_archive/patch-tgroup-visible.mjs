import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 类型单元格真正插入 T 标签
const oldType = `                h('td', null, h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交')),`
if (!s.includes(oldType)) throw new Error('type cell not found')

const newType = `                h('td', null,
                  r.groupLabel ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 6, background: '#fff7e6', borderColor: '#f3d19e', color: '#b45309' } }, r.groupLabel) : null,
                  h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交')),`

s = s.replace(oldType, newType)

// 2) 行样式：同组左侧色条
const oldStyle = `                style: r.color
                  ? { '--row-bg': r.color, ...(isDarkColor(r.color) ? { '--row-fg': '#fff' } : {}) }
                  : undefined,`

if (!s.includes(oldStyle)) throw new Error('row style block not found')

const newStyle = `                style: Object.assign(
                  r.color ? { '--row-bg': r.color, ...(isDarkColor(r.color) ? { '--row-fg': '#fff' } : {}) } : {},
                  r.groupLabel ? { '--group-color': groupColor(r.groupLabel) } : {}
                ),`

s = s.replace(oldStyle, newStyle)

// 3) 行 class 加 grouped
s = s.replace(
  "                className: ((menu && menu.index === i) || selectedRows.includes(i) ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),",
  "                className: ((menu && menu.index === i) || selectedRows.includes(i) ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored ' : '') + (r.groupLabel ? 'pos-row-grouped' : ''),"
)

// 4) 分组颜色工具
s = s.replace(
  "    function splitDateTime(value) {",
  `    function groupColor(label) {
      const colors = ['#b45309', '#7c3aed', '#0f766e', '#be123c', '#1d4ed8', '#4d7c0f']
      const num = Number(String(label || '').replace(/\\D/g, ''))
      return colors[(Number.isFinite(num) ? num : 0) % colors.length]
    }

    function splitDateTime(value) {`
)

// 5) CSS 左侧色条
s = s.replace(
  '.pos-list tr.pos-row-colored td {',
  '.pos-list tr.pos-row-grouped td:first-child { box-shadow: inset 3px 0 0 var(--group-color, #f3d19e); }\n.pos-list tr.pos-row-colored td {'
)

writeFileSync(p, s, 'utf8')
console.log('T chip + group color bar patched')
