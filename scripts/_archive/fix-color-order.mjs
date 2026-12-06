import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 删除后置声明
const late = "  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''\n  const record = { date, side, price, qty, excluded: raw.excluded === true, color }"
if (!s.includes(late)) throw new Error('late color decl not found')
s = s.replace(late, "  const record = { date, side, price, qty, excluded: raw.excluded === true, color }")

// 前置声明（在 side 判定之后）
const anchor = "  if (!side) return null\n"
if (!s.includes(anchor)) throw new Error('side guard not found')
s = s.replace(anchor, anchor + "  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''\n", 1)

writeFileSync(p, s, 'utf8')
console.log('color declaration moved')
