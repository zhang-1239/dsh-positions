import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 浮盈数量 = 剩余股数（整数）
const oldFloat = `        const floatQty = remainingQty > 0 && avgCost > 0
          ? Math.max(0, Math.min(remainingQty, remainingQty - unrecovered / avgCost))
          : 0`
if (!s.includes(oldFloat)) throw new Error('floatQty formula not found')
s = s.replace(oldFloat, `        const floatQty = remainingQty > 0 ? remainingQty : 0`)

// 2) 展开状态
const oldState = "      const [selectedUnassigned, setSelectedUnassigned] = useState({})"
if (!s.includes(oldState)) throw new Error('selectedUnassigned state not found')
s = s.replace(oldState, oldState + "\n      const [openWaveDetails, setOpenWaveDetails] = useState({})")

// 3) 重排轮次卡片
const startMarker = "      const waveCard = (stock, wave) => h('div', { key: wave.id, className: 'pos-div-wave' },"
const endMarker = "        wave.oversold\n          ? h('p', { className: 'pos-div-hint', style: { color: '#b42318' } }, '这一轮卖出数量超过了可用股数，请检查成交记录。')\n          : null,"
const i = s.indexOf(startMarker)
const j = s.indexOf(endMarker, i)
if (i < 0 || j < 0) throw new Error('waveCard block not found')
const tailStart = j + endMarker.length
// find the closing of waveCard: next "\n      )\n" after tailStart
const closeIdx = s.indexOf('\n      )\n', tailStart)
if (closeIdx < 0) throw new Error('waveCard close not found')

const block = `      const waveCard = (stock, wave) => {
        const expanded = openWaveDetails[wave.id] === true
        return h('div', { key: wave.id, className: 'pos-div-wave' },
          h('div', { className: 'pos-div-wave-head' },
            h('div', { className: 'pos-div-stock-title', style: { flexWrap: 'wrap', rowGap: 4 } },
              h('strong', null, wave.label),
              h('span', { className: 'pos-chip ' + (wave.closed ? '' : 'ok'), style: { height: 20, fontSize: 10 } }, wave.closed ? '已结束' : '进行中'),
              h('span', { className: 'pos-muted', style: { fontSize: 11 } },
                wave.closed
                  ? (wave.endDate ? '结束 ' + wave.endDate : '已结束') + (wave.year
                      ? ' · 计入 ' + wave.year + ' 年浮盈' +
                        (stock.dividend && stock.dividend.plan && Object.prototype.hasOwnProperty.call(stock.dividend.plan, String(wave.year))
                          ? '（该年已手填）'
                          : '')
                      : '')
                  : '开始 ' + (wave.startDate || '—')),
              h('span', { style: wave.oversold ? { color: '#b42318', fontSize: 12 } : { fontSize: 12 } },
                '剩余股数 ', h('b', null, fmtQty(wave.remainingQty)), wave.oversold ? '（卖出超过买入）' : ''),
              h('span', { style: { fontSize: 12 } }, '浮盈数量 ', h('b', null, fmtQty(wave.floatQty))),
              h('span', { style: { fontSize: 12 } }, wave.remainingQty <= 1e-9 && wave.unrecovered > 1e-9 ? '本轮亏损（不结转） ' : '未回本金额 ', h('b', null, money(wave.unrecovered))),
              h('span', { style: { fontSize: 12 } }, '现金盈利 ', h('b', null, money(wave.cashProfit))),
              h('span', { style: { fontSize: 12 } }, '买入成本 ', h('b', null, money(wave.totalBuyCost))),
              h('span', { style: { fontSize: 12 } }, '卖出回款 ', h('b', null, money(wave.sellProceeds))),
              (wave.openingQty || wave.openingCost)
                ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '期初结转 ' + fmtQty(wave.openingQty) + ' 股 / 未回本成本 ' + money(wave.openingCost))
                : null
            ),
            h('div', { className: 'pos-div-wave-actions' },
              wave.records.length
                ? h('button', {
                    className: 'pos-link',
                    onClick: () => setOpenWaveDetails((prev) => Object.assign({}, prev, { [wave.id]: !prev[wave.id] }))
                  }, expanded ? '收起明细' : '成交明细 ' + wave.records.length + ' 笔')
                : null,
              wave.closed
                ? h('button', { className: 'pos-link', onClick: () => reopenWave(stock.name, wave.id) }, '重新打开')
                : h('button', { className: 'pos-link', onClick: () => closeWave(stock.name, wave.id) }, '结束本轮'),
              h('button', { className: 'pos-link', onClick: () => renameWave(stock.name, wave.id, wave.label) }, '改名'),
              h('button', { className: 'pos-link danger', onClick: () => deleteWave(stock.name, wave.id) }, '删除')
            )
          ),
          wave.records.length
            ? (expanded
                ? h('div', { className: 'pos-table-wrap', style: { marginTop: 8 } },
                    h('table', { className: 'pos-list' },
                      h('thead', null, h('tr', null,
                        h('th', null, '日期'), h('th', null, '方向'), h('th', null, '价格'),
                        h('th', null, '数量'), h('th', null, '费用'), h('th', null, '净额'), h('th', null, '操作')
                      )),
                      h('tbody', null, wave.records.map((r, idx) => h('tr', { key: idx },
                        h('td', null, r.date + (r.time ? ' ' + r.time : '')),
                        h('td', null, h('span', { className: 'pos-side ' + (r.side === '买入' ? 'buy' : 'sell') }, r.side)),
                        h('td', null, fmtPrice(r.price)),
                        h('td', null, fmtQty(r.qty)),
                        h('td', null, fmtAmount(r.fee)),
                        h('td', null, fmtAmount(r.net)),
                        h('td', null, h('button', { className: 'pos-link danger', onClick: () => unassignWaveRow(stock.name, r._index) }, '移出本轮'))
                      )))
                    )
                  )
                : null)
            : h('div', { className: 'pos-muted', style: { fontSize: 12, padding: '4px 0' } }, '这一轮还没有买入/卖出记录。'),
          (wave.remainingQty <= 1e-9 && wave.unrecovered > 1e-9 && !wave.oversold)
            ? h('p', { className: 'pos-div-hint' }, '本轮已经清仓，上面的是本轮亏损，不再结转到下一轮。')
            : null,
          wave.oversold
            ? h('p', { className: 'pos-div-hint', style: { color: '#b42318' } }, '这一轮卖出数量超过了可用股数，请检查成交记录。')
            : null`

s = s.slice(0, i) + block + s.slice(closeIdx)

writeFileSync(p, s, 'utf8')
console.log('wave card layout + floatQty patched')
