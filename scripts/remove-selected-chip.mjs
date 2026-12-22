import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 删除「已选 N 行」提示
const chip = `          selectedRows.length
            ? h('span', { className: 'pos-chip', style: { height: 24 } }, '已选 ' + selectedRows.length + ' 行')
            : null,
`
if (!s.includes(chip)) throw new Error('selected chip not found')
s = s.replace(chip, '')

// 删除「补时间」按钮
const startMarker = "          selectedRows.length && onSetRecordTimes"
const endMarker = "          h('span', { style: { marginLeft: 'auto' } }),"
const i = s.indexOf(startMarker)
const j = s.indexOf(endMarker, i)
if (i < 0 || j < 0) throw new Error('补时间 block not found')
s = s.slice(0, i) + s.slice(j)

writeFileSync(p, s, 'utf8')
console.log('removed selected-count chip and fill-time button')
