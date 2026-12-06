import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\index.js'
let s = readFileSync(p, 'utf8')

const helper = `
function buildTableRows(words) {
  const list = (Array.isArray(words) ? words : [])
    .filter((w) => w && typeof w.t === 'string' && Number.isFinite(Number(w.x)) && Number.isFinite(Number(w.y)))
    .map((w) => ({ t: w.t, x: Number(w.x), y: Number(w.y), h: Number(w.h) || 12 }))
  if (!list.length) return []
  const heights = list.map((w) => w.h).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 12
  const tolerance = Math.max(6, medianH * 0.55)
  const rows = []
  for (const word of list.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const cy = word.y + word.h / 2
    let row = null
    for (const candidate of rows) {
      if (Math.abs(candidate.cy - cy) <= tolerance) { row = candidate; break }
    }
    if (!row) { row = { cy, words: [] }; rows.push(row) }
    row.words.push(word)
    row.cy = row.words.reduce((sum, w) => sum + w.y + w.h / 2, 0) / row.words.length
  }
  return rows
    .sort((a, b) => a.cy - b.cy)
    .map((row) => row.words.sort((a, b) => a.x - b.x).map((w) => w.t).join(' | '))
    .filter((line) => line.replace(/[|\\s]/g, '').length > 0)
}
`

const anchor = 'const ocrDebugPaths = []'
if (!s.includes(anchor)) throw new Error('anchor missing')
s = s.replace(anchor, helper + '\n' + anchor)

const oldReturn = `    return raw.split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean)`
if (!s.includes(oldReturn)) throw new Error('return block missing')
const newReturn = `    let rowsText = []
    try {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.words)) {
        rowsText = buildTableRows(parsed.words)
        if (rowsText.length) return rowsText
      }
    } catch { /* 不是 JSON，按纯文本处理 */ }
    return raw.split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean)`
s = s.replace(oldReturn, newReturn)

writeFileSync(p, s, 'utf8')
console.log('coordinate rows wired')
