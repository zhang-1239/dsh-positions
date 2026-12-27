import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `          wave.oversold
            ? h('p', { className: 'pos-div-hint', style: { color: '#b42318' } }, '这一轮卖出数量超过了可用股数，请检查成交记录。')
            : null
      )

      const stocksSection = stocks.map((stock) => {`

if (!s.includes(old)) throw new Error('broken tail not found')

const neu = `          wave.oversold
            ? h('p', { className: 'pos-div-hint', style: { color: '#b42318' } }, '这一轮卖出数量超过了可用股数，请检查成交记录。')
            : null,
          wave.closed
            ? null
            : h('p', { className: 'pos-div-hint' }, '进行中的结果会跟着新成交变化；点「结束本轮」后才计入年度浮盈。')
        )
      }

      const stocksSection = stocks.map((stock) => {`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('wave card tail fixed')
