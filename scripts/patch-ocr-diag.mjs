import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

// OCR 结果解析：NO_ENGINE 明确报错
const old = `    let rowsText = []
    try {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.words)) {
        rowsText = buildTableRows(parsed.words)
        if (rowsText.length) return rowsText
      }
    } catch { /* 不是 JSON，按纯文本处理 */ }`

if (!s.includes(old)) throw new Error('ocr parse block not found')

const neu = `    let rowsText = []
    try {
      const parsed = JSON.parse(raw)
      if (parsed && parsed.error === 'NO_ENGINE') {
        const langs = Array.isArray(parsed.languages) && parsed.languages.length ? parsed.languages.join('、') : '无'
        throw new Error('这台电脑没有可用的 Windows OCR（已装语言：' + langs + '）。可在 Windows 设置里安装中文 OCR 语言包，或改用 Excel/CSV 导入。')
      }
      if (parsed && Array.isArray(parsed.words)) {
        rowsText = buildTableRows(parsed.words)
        if (rowsText.length) return rowsText
        return []
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('Windows OCR')) throw error
    }`

s = s.replace(old, neu)

// 最终错误信息优先显示 OCR 原因
const oldErr = `            error: harnessError
              ? '识别失败：' + harnessError + '（可在「视觉接口设置」里指定一个支持图片的模型）'
              : '没有识别出成交记录，换一张更清晰的截图试试',`

if (!s.includes(oldErr)) throw new Error('final error block not found')

const newErr = `            error: ocrError
              ? '截图识别失败：' + ocrError
              : (harnessError
                ? '识别失败：' + harnessError + '（可在「备用接口」里指定一个支持图片的模型）'
                : '没有识别出成交记录，换一张更清晰的截图试试'),`

s = s.replace(oldErr, newErr)

writeFileSync(p, s, 'utf8')
console.log('ocr diagnostics patched')
