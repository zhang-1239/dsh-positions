import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) buildRecords：不丢弃，标记 invalid
const old = `        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,
          price: get('price'),
          qty: Number.isFinite(qty) ? String(qty) : get('qty'),
          fee: get('fee'),
          name: get('name') || (options.defaultName || '')
        }
      }).filter((r) => r.side && Number(r.price) > 0 && Number(r.qty) > 0)`

if (!s.includes(old)) throw new Error('buildRecords tail not found')

const neu = `        let qty = Number(get('qty'))
        let side = normSide(get('side')) || (mapping.side === undefined ? (options.side || '') : '')
        if (Number.isFinite(qty) && qty < 0) { qty = Math.abs(qty); side = '卖出' }
        const price = get('price')
        let invalid = ''
        if (!side) invalid = '缺少方向'
        else if (!(Number(price) > 0)) invalid = '价格无效'
        else if (!(Number.isFinite(qty) && qty > 0)) invalid = '数量无效'
        return {
          date: normalizeDate(get('date') || options.date || today()),
          side,
          price,
          qty: Number.isFinite(qty) ? String(qty) : get('qty'),
          fee: get('fee'),
          name: get('name') || (options.defaultName || ''),
          invalid
        }
      })`

s = s.replace(old, neu)

// 2) applyTable：统计无法解析的行
s = s.replace(
  "        const dupCount = parsed.filter((r) => r.duplicate).length",
  "        const dupCount = parsed.filter((r) => r.duplicate).length\n        const invalidCount = parsed.filter((r) => r.invalid).length"
)

s = s.replace(
  "            + (dupCount ? '，' + dupCount + ' 条与已有记录重复（日期+方向+价格+数量一致），导入时会跳过' : '')",
  "            + (dupCount ? '，' + dupCount + ' 条与已有记录重复（日期+方向+价格+数量一致），导入时会跳过' : '')\n            + (invalidCount ? '，' + invalidCount + ' 条无法解析（见红色行，导入时会跳过）' : '')"
)

// 3) unmatched 不计无法解析的行
s = s.replace(
  '      const unmatched = rows.filter((r) => !r.name).length',
  '      const unmatched = rows.filter((r) => !r.invalid && !r.name).length'
)

// 4) 预览行：红色 + 原因
s = s.replace(
  "                  block.items.forEach(({ row: r, index: i }) => nodes.push(h('tr', { key: i, className: r.name ? '' : 'unmatched' },",
  "                  block.items.forEach(({ row: r, index: i }) => nodes.push(h('tr', { key: i, className: (r.invalid || !r.name) ? 'unmatched' : '' },"
)

s = s.replace(
  "                  r.duplicate ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fef3f2', borderColor: '#fecdca', color: '#b42318' } }, '重复，跳过') : null,",
  "                  r.duplicate ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fef3f2', borderColor: '#fecdca', color: '#b42318' } }, '重复，跳过') : null,\n                  r.invalid ? h('span', { className: 'pos-chip', style: { height: 20, fontSize: 10, marginRight: 4, background: '#fef3f2', borderColor: '#fecdca', color: '#b42318' } }, r.invalid) : null,"
)

// 5) 导入时跳过 invalid
s = s.replace(
  '            for (const r of rows.filter((row) => !row.duplicate)) {',
  '            for (const r of rows.filter((row) => !row.duplicate && !row.invalid)) {'
)

writeFileSync(p, s, 'utf8')
console.log('invalid rows surfaced, negative qty handled')
