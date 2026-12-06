import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const oldRow = `              return h('tr', {
                key: 'h' + i,
                style: r.color ? { backgroundColor: r.color } : undefined,`

if (!s.includes(oldRow)) throw new Error('row open not found')

const newRow = `              return h('tr', {
                key: 'h' + i,
                className: menu && menu.index === i ? 'pos-row-active' : undefined,
                style: r.color ? { backgroundColor: r.color } : undefined,`

s = s.replace(oldRow, newRow)

s = s.replace(
  '.pos-ctx-mask { position:fixed; inset:0; z-index:80; }',
  '.pos-ctx-mask { position:fixed; inset:0; z-index:80; }\n.pos-row-active td { box-shadow: inset 0 0 0 2px #2457d6; background-image: linear-gradient(rgba(36,87,214,.12), rgba(36,87,214,.12)); }'
)

writeFileSync(p, s, 'utf8')
console.log('active row highlight patched')
