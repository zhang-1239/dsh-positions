import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 移除后置声明
const late = "  const groupId = /^[A-Za-z0-9_-]{1,24}$/.test(String(raw.groupId || '')) ? String(raw.groupId) : ''\n  const groupLabel = str(raw.groupLabel).slice(0, 12)\n"
if (!s.includes(late)) throw new Error('late group decl not found')
s = s.replace(late, '')

// 前置声明（在 color 之后）
const anchor = "  const color = /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? String(raw.color).toLowerCase() : ''\n"
if (!s.includes(anchor)) throw new Error('color anchor missing')
s = s.replace(anchor, anchor + `  const groupId = /^[A-Za-z0-9_-]{1,24}$/.test(String(raw.groupId || '')) ? String(raw.groupId) : ''
  const groupLabel = str(raw.groupLabel).slice(0, 12)
`)

writeFileSync(p, s, 'utf8')
console.log('group declaration moved up')
