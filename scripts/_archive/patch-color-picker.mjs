import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 调色板：加深灰 + 自定义取色
const oldPalette = `              ['', '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#f3f4f6'].map((c) => h('button', {
                key: c || 'none',
                className: 'pos-color' + (c === '' ? ' none' : ''),
                style: c ? { background: c } : undefined,
                title: c || '无颜色',
                onClick: () => {
                  onSetRecordColor && onSetRecordColor(stock.name, menu.index, c)
                  setMenu(null)
                }
              }))`

if (!s.includes(oldPalette)) throw new Error('palette not found')

const newPalette = `              ['', '#fee2e2', '#ffedd5', '#fef9c3', '#dcfce7', '#dbeafe', '#ede9fe', '#f3f4f6', '#4b5563'].map((c) => h('button', {
                key: c || 'none',
                className: 'pos-color' + (c === '' ? ' none' : ''),
                style: c ? { background: c } : undefined,
                title: c ? c : '无颜色',
                onClick: () => {
                  onSetRecordColor && onSetRecordColor(stock.name, menu.index, c)
                  setMenu(null)
                }
              })),
              h('label', { className: 'pos-color custom', title: '自定义颜色' },
                h('input', {
                  type: 'color',
                  onChange: (e) => {
                    onSetRecordColor && onSetRecordColor(stock.name, menu.index, e.target.value)
                    setMenu(null)
                  }
                }))`

s = s.replace(oldPalette, newPalette)

// 2) 深色底时文字反白
const oldRowStyle = `                style: r.color ? { backgroundColor: r.color } : undefined,`
if (!s.includes(oldRowStyle)) throw new Error('row style not found')

const newRowStyle = `                style: r.color ? { backgroundColor: r.color, color: isDarkColor(r.color) ? '#fff' : undefined } : undefined,`

s = s.replace(oldRowStyle, newRowStyle)

// 3) 颜色亮度工具
s = s.replace(
  "    function cellValue(s, key) {",
  `    function isDarkColor(hex) {
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''))
      if (!m) return false
      const r = parseInt(m[1], 16)
      const g = parseInt(m[2], 16)
      const b = parseInt(m[3], 16)
      return (0.299 * r + 0.587 * g + 0.114 * b) < 130
    }

    function cellValue(s, key) {`
)

// 4) CSS 自定义取色块
s = s.replace(
  ".pos-color.none::after {",
  ".pos-color.custom { position:relative; overflow:hidden; background:conic-gradient(from 0deg, #f87171, #fbbf24, #4ade80, #60a5fa, #a78bfa, #f87171); }\n.pos-color.custom input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; border:0; padding:0; }\n.pos-color.none::after {"
)

writeFileSync(p, s, 'utf8')
console.log('color palette + custom picker patched')
