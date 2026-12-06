import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// 1) 视觉调用：空文本时返回明确原因
const oldTail = `  return { ok: true, text }
}

function buildTableRows`

if (!s.includes(oldTail)) throw new Error('recognizeViaHarness tail not found')

const newTail = `  if (!String(text || '').trim()) {
    return { ok: false, error: '模型收到图片但没有返回任何文字（可能是纯文本模型，读不了图）', empty: true }
  }
  return { ok: true, text }
}

function buildTableRows`

s = s.replace(oldTail, newTail)

// 2) 最终错误：区分“模型读不了图”
const oldErr = `              : (harnessError
                ? '识别失败：' + harnessError + '（可在「备用接口」里指定一个支持图片的模型）'
                : '没有识别出成交记录，换一张更清晰的截图试试'),`

if (!s.includes(oldErr)) throw new Error('final error not found')

const newErr = `              : (harnessError
                ? (harnessError.includes('读不了图')
                  ? '当前 Harness 模型不支持读图，所以截图识别用不了。请换一个支持图片的模型，或在「备用接口」里配置一个视觉接口；也可以先用 Excel/CSV 导入。'
                  : '识别失败：' + harnessError)
                : '没有识别出成交记录，换一张更清晰的截图试试'),`

s = s.replace(oldErr, newErr)

writeFileSync(p, s, 'utf8')
console.log('vision-empty diagnostics patched')
