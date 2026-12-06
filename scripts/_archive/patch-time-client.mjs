import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 日期时间拆分
const anchor = "    function looksLikeName(cell) {"
if (!s.includes(anchor)) throw new Error('looksLikeName anchor missing')

const helper = `    function splitDateTime(value) {
      const m = /^(\\d{4}-\\d{2}-\\d{2})(?:[ T](\\d{2}:\\d{2}(?::\\d{2})?))?$/.exec(String(value || '').trim())
      if (!m) return { date: normalizeDate(value), time: '' }
      return { date: m[1], time: m[2] || '' }
    }

` + anchor

s = s.replace(anchor, helper)

// 2) buildRecords 带 time
const oldDate = `        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,`
if (!s.includes(oldDate)) throw new Error('buildRecords date not found')

const newDate = `        const dt = splitDateTime(get('date') || options.date || today())
        return {
          date: dt.date,
          time: dt.time,
          side,`

s = s.replace(oldDate, newDate)

// 3) OCR 识别结果拼行时带上时间
const oldLine = `          const raw = list.map((r) => [r.date || '', r.side || '', r.price || '', r.qty || '', '', r.name || ''].join(',')).join('\\n')`
if (!s.includes(oldLine)) throw new Error('ocr line build not found')
s = s.replace(oldLine, `          const raw = list.map((r) => {
            const when = r.time ? ((r.date || today()) + ' ' + r.time) : (r.date || '')
            return [when, r.side || '', r.price || '', r.qty || '', '', r.name || ''].join(',')
          }).join('\\n')`)

// 4) 导入时提交 time，并在结束后按时间排序
const oldImport = `              const payload = dividend
                ? { name: r.name, date: r.date, side: r.side, amount: r.amount }
                : { name: r.name, date: r.date, side: r.side, price: r.price, qty: r.qty }`
if (!s.includes(oldImport)) throw new Error('import payload not found')

const newImport = `              const payload = dividend
                ? { name: r.name, date: r.date, time: r.time || '', side: r.side, amount: r.amount }
                : { name: r.name, date: r.date, time: r.time || '', side: r.side, price: r.price, qty: r.qty }`

s = s.replace(oldImport, newImport)

const oldDone = `            setEntryOpen(false)
            setEntrySeed(null)`
if (!s.includes(oldDone)) throw new Error('import done block not found')
s = s.replace(oldDone, `            const names = Array.from(new Set(rows.filter((x) => !x.duplicate && !x.invalid).map((x) => x.name)))
            for (const name of names) await act('sortRecords', { name })
            setEntryOpen(false)
            setEntrySeed(null)`)

// 5) 识别提示词加 time 字段
s = s.replace(
  "'每项字段：date（YYYY-MM-DD）、side（买入/卖出/分红）、price（数字）、qty（数字）、name（股票名称，没有就空字符串）。'",
  "'每项字段：date（YYYY-MM-DD）、time（HH:MM:SS，图片里有时就填，没有就空字符串）、side（买入/卖出/分红）、price（数字）、qty（数字）、name（股票名称，没有就空字符串）。'"
)

writeFileSync(p, s, 'utf8')
console.log('client time handling patched')
