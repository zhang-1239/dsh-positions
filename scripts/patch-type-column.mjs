import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 实际成交：类型一律「实际成交」
const oldType = `                h('span', { className: 'pos-muted', style: { fontSize: 12 } },
                  r.side === '分红' ? '分红' : (r.side === '红利税' ? '红利税' : '实际成交')),`

if (!s.includes(oldType)) throw new Error('record type cell not found')

const newType = `                h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '实际成交'),`

s = s.replace(oldType, newType)

// 测算已保存：去掉背景色，纯文本
const oldSaved = `                  row.saved
                    ? h('span', { className: 'pos-chip ok', style: { height: 22, fontSize: 11 } }, '已保存')
                    : h('button', { className: 'pos-link', onClick: () => saveRow(i) }, '保存'),`

if (!s.includes(oldSaved)) throw new Error('saved cell not found')

const newSaved = `                  row.saved
                    ? h('span', { className: 'pos-muted', style: { fontSize: 12 } }, '已保存')
                    : h('button', { className: 'pos-link', onClick: () => saveRow(i) }, '保存'),`

s = s.replace(oldSaved, newSaved)

writeFileSync(p, s, 'utf8')
console.log('type column simplified')
