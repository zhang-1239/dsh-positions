import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// askHarnessText: 关闭推理 + 系统提示直接输出
const re = /  const result = await llm\.stream\(\{\n    provider: sel\.provider,\n    model: sel\.model,\n    sessionId: 'dsh-positions',\n    temperature: 0,\n    messages: \[\{\n      role: 'user',/
if (!re.test(s)) throw new Error('askHarnessText stream not found')

s = s.replace(re, `  const result = await llm.stream({
    provider: sel.provider,
    model: sel.model,
    sessionId: 'dsh-positions',
    temperature: 0,
    reasoningEffort: 'off',
    messages: [{
      role: 'user',`)

writeFileSync(p, s, 'utf8')
console.log('reasoning off added')
