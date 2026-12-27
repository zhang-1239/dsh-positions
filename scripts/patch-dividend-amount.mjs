import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 预览里改方向为 分红/红利税 时自动带出金额（price×qty）
const oldSel = `                h('td', null, h('select', {
                  className: 'pos-import-select', value: r.side,
                  onChange: (e) => setRow(i, { side: e.target.value })
                },`
if (!s.includes(oldSel)) throw new Error('preview side select not found')

s = s.replace(oldSel, `                h('td', null, h('select', {
                  className: 'pos-import-select', value: r.side,
                  onChange: (e) => {
                    const side = e.target.value
                    if (side === '分红' || side === '红利税') {
                      const hasAmount = r.amount != null && r.amount !== ''
                      const p = Number(r.price), q = Number(r.qty)
                      const auto = !hasAmount && p > 0 && q > 0 ? Math.round(p * q * 100) / 100 : ''
                      setRow(i, auto !== '' ? { side, amount: auto } : { side })
                    } else {
                      setRow(i, { side })
                    }
                  }
                },`)

// 2) 单行快捷区方向切换同理
const oldQuick = `              h('select', { className: 'pos-import-select', value: rows[0].side, onChange: (e) => setRow(0, { side: e.target.value }) },`
if (!s.includes(oldQuick)) throw new Error('quick side select not found')

s = s.replace(oldQuick, `              h('select', { className: 'pos-import-select', value: rows[0].side, onChange: (e) => {
                const side = e.target.value
                if (side === '分红' || side === '红利税') {
                  const hasAmount = rows[0].amount != null && rows[0].amount !== ''
                  const p = Number(rows[0].price), q = Number(rows[0].qty)
                  const auto = !hasAmount && p > 0 && q > 0 ? Math.round(p * q * 100) / 100 : ''
                  setRow(0, auto !== '' ? { side, amount: auto } : { side })
                } else {
                  setRow(0, { side })
                }
              } },`)

// 3) 导入时金额兜底计算
const oldPayload = `              const payload = dividend
                ? { name: r.name, date: r.date, time: r.time || '', side: r.side, amount: r.amount }`
if (!s.includes(oldPayload)) throw new Error('import payload not found')

s = s.replace(oldPayload, `              const amountFallback = r.amount != null && r.amount !== ''
                ? r.amount
                : (Number(r.price) > 0 && Number(r.qty) > 0 ? Number(r.price) * Number(r.qty) : r.amount)
              const payload = dividend
                ? { name: r.name, date: r.date, time: r.time || '', side: r.side, amount: amountFallback }`)

writeFileSync(p, s, 'utf8')
console.log('dividend amount auto-fill + payload fallback patched')
