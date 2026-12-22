import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 过滤逻辑支持 只看T组 / 不看T组
const oldCond = "        (sideFilter === 'all' || r.side === sideFilter)"
if (!s.includes(oldCond)) throw new Error('filter condition not found')

const newCond = "        (sideFilter === 'all' || (sideFilter === 'tgroup' ? !!r.groupLabel : (sideFilter === 'notgroup' ? !r.groupLabel : r.side === sideFilter)))"
s = s.replace(oldCond, newCond)

// 2) 下拉加两个选项
const oldOpt = `            h('option', { value: '红利税' }, '红利税')),`
if (!s.includes(oldOpt)) throw new Error('side options not found')

const newOpt = `            h('option', { value: '红利税' }, '红利税'),
            h('option', { value: 'tgroup' }, '只看T组'),
            h('option', { value: 'notgroup' }, '不看T组')),`

s = s.replace(oldOpt, newOpt)

writeFileSync(p, s, 'utf8')
console.log('T-group filter options added')
