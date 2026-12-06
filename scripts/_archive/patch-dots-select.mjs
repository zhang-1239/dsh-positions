import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 折线/面积加数据点
const oldDraw = `        return h('g', { key }, area, h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 2 }))`
if (!s.includes(oldDraw)) throw new Error('draw return not found')

const newDraw = `        return h('g', { key },
          area,
          h('path', { d: line, fill: 'none', stroke: color, strokeWidth: 2 }),
          pts.map((pt, i) => h('circle', { key: i, cx: pt[0], cy: pt[1], r: 2.6, fill: color })))`

s = s.replace(oldDraw, newDraw)

// 2) 左键选中行
s = s.replace(
  "      const [menu, setMenu] = useState(null)",
  "      const [menu, setMenu] = useState(null)\n      const [activeRow, setActiveRow] = useState(-1)"
)

const oldRow = `                onDoubleClick: () => { if (!isEdit) { setEditing(i); setDraft(Object.assign({}, r)) } },`
if (!s.includes(oldRow)) throw new Error('double click handler not found')

const newRow = `                onClick: (e) => {
                  if (e.target.closest('button, input, select, label, a')) return
                  setActiveRow(activeRow === i ? -1 : i)
                },
                onDoubleClick: () => { if (!isEdit) { setEditing(i); setDraft(Object.assign({}, r)) } },`

s = s.replace(oldRow, newRow)

// 3) 选中行也套高亮样式
const oldClass = `                className: (menu && menu.index === i ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),`
if (!s.includes(oldClass)) throw new Error('row className not found')
s = s.replace(oldClass, `                className: ((menu && menu.index === i) || activeRow === i ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),`)

writeFileSync(p, s, 'utf8')
console.log('chart dots + row left click patched')
