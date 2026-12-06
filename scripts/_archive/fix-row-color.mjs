import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldRow = `                className: menu && menu.index === i ? 'pos-row-active' : undefined,
                style: r.color ? { backgroundColor: r.color, color: isDarkColor(r.color) ? '#fff' : undefined } : undefined,`

if (!s.includes(oldRow)) throw new Error('row style not found')

const newRow = `                className: (menu && menu.index === i ? 'pos-row-active ' : '') + (r.color ? 'pos-row-colored' : ''),
                style: r.color
                  ? { '--row-bg': r.color, ...(isDarkColor(r.color) ? { '--row-fg': '#fff' } : {}) }
                  : undefined,`

s = s.replace(oldRow, newRow)

s = s.replace(
  '.pos-row-active td {',
  '.pos-list tr.pos-row-colored td { background-color: var(--row-bg); color: var(--row-fg, inherit); }\n.pos-row-active td {'
)

writeFileSync(p, s, 'utf8')
console.log('row color via CSS vars')
