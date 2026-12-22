import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 弹层本身恢复可点击（父级 pointer-events:none 会被继承）
const oldCss = '.pos-ctx { position:fixed;'
if (!s.includes(oldCss)) throw new Error('pos-ctx css not found')
s = s.replace(oldCss, '.pos-ctx { pointer-events:auto; position:fixed;')

// 2) 选完颜色后清掉选中高亮
const oldApply = `      const applyColor = (color) => {
        if (!menu) return
        if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)`
if (!s.includes(oldApply)) throw new Error('applyColor not found')

const newApply = `      const applyColor = (color) => {
        if (!menu) return
        if (onSetRecordColor) onSetRecordColor(stock.name, menu.index, color)
        setSelectedRows((prev) => prev.filter((x) => x !== menu.index))`

s = s.replace(oldApply, newApply)

writeFileSync(p, s, 'utf8')
console.log('color menu clickable + clear highlight')
