import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')
const old = "export const inject = { required: ['webServer', 'llm', 'agentDefaultModel'], optional: ['attachments'] }"
if (!s.includes(old)) throw new Error('inject object not found')
s = s.replace(old, "export const inject = ['webServer', 'llm', 'agentDefaultModel', 'attachments']")
writeFileSync(p, s, 'utf8')
console.log('inject array with attachments')
