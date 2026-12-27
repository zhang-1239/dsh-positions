import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const old = "      label: (str(item.label).trim() || ('第' + (waves.length + 1) + '轮')).slice(0, 20),"
if (!s.includes(old)) throw new Error('wave label line not found')

const neu = "      label: (str(item.label).trim() || ('第' + (waves.length + 1) + '轮')).replace(/波$/, '轮').slice(0, 20),"
s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('existing wave labels migrated to 轮')
