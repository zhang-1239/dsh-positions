import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const re = /const ocrPrompt = \[[\s\S]*?\]\.join\('\\n'\)/
if (!re.test(s)) throw new Error('ocrPrompt block not found')

const replacement = `const cleaned = ocrLines.map((line) => line
            .replace(/([\\u4e00-\\u9fa5])\\s+(?=[\\u4e00-\\u9fa5])/g, '$1')
            .replace(/：/g, ':')
            .replace(/\\s+/g, ' ')
            .trim()).filter(Boolean)
          const ocrPrompt = [
            '你是成交记录提取器。下面是从券商 App 截图 OCR 出来的文字，顺序按位置，可能缺列或不完整。',
            '只输出一个 JSON 数组，不要解释、不要 Markdown、不要任何多余文字。',
            '每项格式：{"date":"YYYY-MM-DD","side":"买入/卖出/分红","price":数字,"qty":数字,"name":"股票名"}',
            '没有日期就用今天的日期；判断不了的行跳过；一条都没有就输出 []。',
            'OCR 文字：',
            cleaned.join('\\n')
          ].join('\\n')`

s = s.replace(re, replacement)
writeFileSync(p, s, 'utf8')
console.log('ocr prompt replaced')
