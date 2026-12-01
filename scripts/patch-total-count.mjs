import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = "          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '条'),"
if (!s.includes(old)) throw new Error('anchor missing')

const neu = `          h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '条'),
          h('span', { className: 'pos-muted', style: { fontSize: 11 } },
            '/ 共 ' + stock.records.length + ' 条' + (filtered.length !== stock.records.length ? '（筛选后 ' + filtered.length + ' 条）' : '')),`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('total count added')
