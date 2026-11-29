import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 注入 attachments（可选）
const oldInject = "export const inject = ['webServer', 'llm', 'agentDefaultModel']"
if (!s.includes(oldInject)) throw new Error('inject line not found')
s = s.replace(oldInject, "export const inject = { required: ['webServer', 'llm', 'agentDefaultModel'], optional: ['attachments'] }")

// 2) 图片先存附件服务再发给模型
const oldPart = `      { type: 'image', attachment: { mediaType: m[1], data: m[2] } }`

if (!s.includes(oldPart)) throw new Error('image part not found')

const newPart = `      { type: 'image', attachment }`

s = s.replace(oldPart, newPart)

// 在 messages 构造前插入 admitted 逻辑
const oldMsg = `  const messages = [{
    role: 'user',
    source: { kind: 'user' },
    content: [`

if (!s.includes(oldMsg)) throw new Error('messages block not found')

const newMsg = `  const bytes = Buffer.from(m[2], 'base64')
  let attachment = { mediaType: m[1], data: m[2] }
  const sink = ctx.attachments
  if (sink && typeof sink.saveImages === 'function') {
    const maxBytes = sink.imageLimits && sink.imageLimits.maxImageBytes
    if (typeof maxBytes === 'number' && bytes.length > maxBytes) {
      return { ok: false, error: '图片过大（上限 ' + maxBytes + ' 字节）' }
    }
    const refs = await sink.saveImages([{ data: bytes, mediaType: m[1] }])
    if (refs && refs[0]) attachment = refs[0]
  }
  const messages = [{
    role: 'user',
    source: { kind: 'user' },
    content: [`

s = s.replace(oldMsg, newMsg)

writeFileSync(p, s, 'utf8')
console.log('attachment admission patched')
