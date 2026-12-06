import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 表头加「操作」
const oldHead = "            ['日期', '方向', '价格', '数量', '费用', '当次含费用投入', '累计数量', '累计投入', '累计成本', '类型']"
if (!s.includes(oldHead)) throw new Error('ledger header not found')
s = s.replace(oldHead, "            ['日期', '方向', '价格', '数量', '费用', '当次含费用投入', '累计数量', '累计投入', '累计成本', '类型', '操作']")

// 实际成交行：类型与操作拆开
const oldRecord = `                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交'),
                onMoveRecord ? h('button', { className: 'pos-link', style: { marginLeft: 6 }, onClick: () => onMoveRecord(stock.name, i, -1) }, '↑') : null,
                onMoveRecord ? h('button', { className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, 1) }, '↓') : null,
                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

if (!s.includes(oldRecord)) throw new Error('record row tail not found')

const newRecord = `                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交')
              ),
              h('td', null,
                onMoveRecord ? h('button', { className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, -1) }, '↑') : null,
                onMoveRecord ? h('button', { className: 'pos-link', onClick: () => onMoveRecord(stock.name, i, 1) }, '↓') : null,
                h('button', { className: 'pos-link danger', style: { marginLeft: 6 }, onClick: () => onDeleteRecord(stock.name, r) }, '删除')`

s = s.replace(oldRecord, newRecord)

// 测算行：类型与操作拆开
const oldCalc = `                h('td', null,
                  row.saved
                    ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '已保存')
                    : h('button', { className: 'pos-link', onClick: () => saveRow(i) }, '保存'),
                  h('button', { className: 'pos-link danger', style: { marginLeft: 4 }, onClick: () => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setDirty(true) } }, '删除')
                )`

if (!s.includes(oldCalc)) throw new Error('calc row tail not found')

const newCalc = `                h('td', null,
                  row.saved
                    ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '已保存')
                    : h('button', { className: 'pos-link', onClick: () => saveRow(i) }, '保存')
                ),
                h('td', null,
                  h('button', { className: 'pos-link danger', onClick: () => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setDirty(true) } }, '删除')
                )`

s = s.replace(oldCalc, newCalc)

writeFileSync(p, s, 'utf8')
console.log('ledger split type/ops columns')
