import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const fnIndex = s.indexOf('async function recognizeViaHarness')
if (fnIndex < 0) throw new Error('function not found')
const tailIndex = s.indexOf('  return { ok: true, text }', fnIndex)
if (tailIndex < 0) throw new Error('tail not found')

const replacement = `  if (!String(text || '').trim()) {
    return { ok: false, error: '模型收到图片但没有返回任何文字（可能是纯文本模型，读不了图）', empty: true }
  }
  return { ok: true, text }`

s = s.slice(0, tailIndex) + replacement + s.slice(tailIndex + '  return { ok: true, text }'.length)

// 最终错误文案
const oldErr = "                ? '识别失败：' + harnessError + '（可在「备用接口」里指定一个支持图片的模型）'"
if (!s.includes(oldErr)) throw new Error('error text not found')
const newErr = "                ? (String(harnessError).includes('读不了图')\n                  ? '当前 Harness 模型不支持读图，所以截图识别用不了。请换一个支持图片的模型，或在「备用接口」里配置视觉接口；也可以先用 Excel/CSV 导入。'\n                  : '识别失败：' + harnessError)"
s = s.replace(oldErr, newErr)

writeFileSync(p, s, 'utf8')
console.log('vision empty handling patched')
