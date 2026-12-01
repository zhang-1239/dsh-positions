import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldWindow = `          h('div', {
            className: 'pos-timeline-window',
            style: { left: left + '%', width: Math.max(0.5, right - left) + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'move', startIndex: indexAt(e.clientX), startRange: [range[0], range[1]] }) }
          }),
          h('div', {
            className: 'pos-timeline-handle', style: { left: left + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'start' }) }
          }),
          h('div', {
            className: 'pos-timeline-handle', style: { left: right + '%' },
            onMouseDown: (e) => { e.preventDefault(); setDrag({ mode: 'end' }) }
          })`

if (!s.includes(oldWindow)) throw new Error('timeline window block not found')

const newWindow = `          h('div', {
            className: 'pos-timeline-window',
            style: { left: left + '%', width: Math.max(0.5, right - left) + '%' },
            onMouseDown: (e) => {
              if (e.target.dataset.edge) return
              e.preventDefault()
              setDrag({ mode: 'move', startIndex: indexAt(e.clientX), startRange: [range[0], range[1]] })
            }
          },
            h('span', {
              className: 'pos-window-edge left', 'data-edge': 'start',
              onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); setDrag({ mode: 'start' }) }
            }),
            h('span', {
              className: 'pos-window-edge right', 'data-edge': 'end',
              onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); setDrag({ mode: 'end' }) }
            })
          )`

s = s.replace(oldWindow, newWindow)

// CSS：去掉手柄，改成框 + 边缘
s = s.replace(
  ".pos-timeline-window { position:absolute; top:0; bottom:0; background:rgba(36,87,214,.12); border-left:2px solid #2457d6; border-right:2px solid #2457d6; cursor:grab; }",
  ".pos-timeline-window { position:absolute; top:0; bottom:0; background:rgba(36,87,214,.14); border:2px solid #2457d6; border-radius:6px; cursor:grab; box-sizing:border-box; }\n.pos-timeline-window:active { cursor:grabbing; }\n.pos-window-edge { position:absolute; top:0; bottom:0; width:10px; cursor:ew-resize; }\n.pos-window-edge.left { left:-2px; }\n.pos-window-edge.right { right:-2px; }"
)
s = s.replace(
  ".pos-timeline-handle { position:absolute; top:0; bottom:0; width:8px; margin-left:-4px; background:#2457d6; border-radius:3px; cursor:ew-resize; }\n",
  ""
)

writeFileSync(p, s, 'utf8')
console.log('window frame drag patched')
