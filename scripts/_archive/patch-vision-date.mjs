import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const old = "          '如果图片里没有日期，date 用今天。无法识别的行直接跳过。'"

if (!s.includes(old)) throw new Error('prompt line not found')

const neu = "          '如果图片里没有日期，date 用 ' + new Date().toISOString().slice(0, 10) + '。无法识别的行直接跳过。'"

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('vision prompt date injected')
