import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 删除图内顶部两个指标名（会与轴刻度重叠）
const oldLabels = `        h('text', { x: 6, y: P.t + 10, fontSize: 11, fill: METRIC_COLOR(primary) }, METRIC_LABEL(primary)),
        hasSecondary ? h('text', { x: W - 6, y: P.t + 10, textAnchor: 'end', fontSize: 11, fill: METRIC_COLOR(secondary) }, METRIC_LABEL(secondary)) : null,
`
if (!s.includes(oldLabels)) throw new Error('in-chart labels not found')
s = s.replace(oldLabels, '')

// 2) 图表上方加图例
const anchor = `        h(ChartSvg, { points: displayPoints, primary, primaryType, secondary, secondaryType, imported, range: [start, finish], benchmark: benchSeries }),`
if (!s.includes(anchor)) throw new Error('ChartSvg call not found')

const legend = `        h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', margin: '2px 0 6px', fontSize: 12, color: '#475467' } },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
            h('span', { style: { width: 10, height: 10, borderRadius: 5, background: METRIC_COLOR(primary), display: 'inline-block' } }),
            METRIC_LABEL(primary)),
          secondary !== 'none'
            ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                h('span', { style: { width: 10, height: 10, borderRadius: 5, background: METRIC_COLOR(secondary), display: 'inline-block' } }),
                METRIC_LABEL(secondary))
            : null,
          benchOn && benchSeries && Array.isArray(benchSeries.idx) && benchSeries.idx.length
            ? [
                h('span', { key: 'bl1', style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                  h('span', { style: { width: 18, borderTop: '2px dashed #d64545', display: 'inline-block' } }),
                  '同期大盘涨跌（%，涨红跌绿）'),
                h('span', { key: 'bl2', style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
                  h('span', { style: { width: 18, borderTop: '2px solid #2457d6', display: 'inline-block' } }),
                  '我的累计收益（%）')
              ]
            : null
        ),

` + anchor

s = s.replace(anchor, legend)

writeFileSync(p, s, 'utf8')
console.log('legend added, in-chart metric labels removed')
