import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) parseTable：在前 5 行里找表头，并识别表头上方的标题行（如股票名）
const oldTable = `      const first = lines[0].split(',').map((cell) => cell.trim())
      const looksLikeHeader = first.some((cell) => Object.keys(COLUMN_ALIASES).some((key) => matchHeader(cell, key)))
      const header = looksLikeHeader ? first : first.map((_, i) => '第' + (i + 1) + '列')
      const body = looksLikeHeader ? lines.slice(1) : lines`

if (!s.includes(oldTable)) throw new Error('parseTable head not found')

const newTable = `      const scanned = lines.slice(0, 6).map((line) => line.split(',').map((cell) => cell.trim()))
      const headerIndex = scanned.findIndex((cells) => cells.some((cell) => Object.keys(COLUMN_ALIASES).some((key) => matchHeader(cell, key))))
      const looksLikeHeader = headerIndex >= 0
      const first = looksLikeHeader ? scanned[headerIndex] : scanned[0]
      const header = looksLikeHeader ? first : first.map((_, i) => '第' + (i + 1) + '列')
      const body = looksLikeHeader ? lines.slice(headerIndex + 1) : lines
      let defaultName = ''
      if (looksLikeHeader) {
        for (let i = headerIndex - 1; i >= 0; i--) {
          const cells = scanned[i].filter(Boolean)
          if (cells.length === 1 && looksLikeName(cells[0])) { defaultName = cells[0]; break }
          if (cells.length > 1 && looksLikeName(cells[0])) { defaultName = cells[0]; break }
        }
      }`

s = s.replace(oldTable, newTable)

// 2) parseTable 返回值带 defaultName（两处 return）
s = s.replace('      return { header, rows, mapping }', '      return { header, rows, mapping, defaultName }')

// 3) buildRecords：负数数量 = 卖出，且支持默认股票名
const oldBuild = `        return {
          date: normalizeDate(get('date') || options.date || today()),
          side: normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : ''),
          price: get('price'),
          qty: get('qty'),
          fee: get('fee'),
          name: get('name')
        }`

if (!s.includes(oldBuild)) throw new Error('buildRecords body not found')

const newBuild = `        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,
          price: get('price'),
          qty: Number.isFinite(qty) ? String(qty) : get('qty'),
          fee: get('fee'),
          name: get('name') || (options.defaultName || '')
        }`

s = s.replace(oldBuild, newBuild)

// 4) applyTable 传入 defaultName
s = s.replace(
  'const filled = buildRecords(table, mapping, { side: defaultSide, date: today() }).map((r) => {',
  'const filled = buildRecords(table, mapping, { side: defaultSide, date: today(), defaultName: table.defaultName || \'\' }).map((r) => {'
)

writeFileSync(p, s, 'utf8')
console.log('negative qty + title row patched')
