import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 弹窗点外部不再关闭
s = s.replace(
  "      return h('div', { className: 'pos-mask', onClick: (e) => { if (e.target === e.currentTarget) props.onClose() } },",
  "      return h('div', { className: 'pos-mask' },"
)

// 2) 预览行：日期/方向/价格/数量可编辑
const oldCells = `                h('td', null, r.date),
                h('td', null, r.side),
                h('td', null, r.price),
                h('td', null, r.qty),
                h('td', null, r.fee || '—'),`

if (!s.includes(oldCells)) throw new Error('preview cells not found')

const newCells = `                h('td', null, h('input', {
                  type: 'date', className: 'pos-cell-input', style: { width: 120 }, value: r.date,
                  onChange: (e) => setRow(i, { date: e.target.value })
                })),
                h('td', null, h('select', {
                  className: 'pos-import-select', value: r.side,
                  onChange: (e) => setRow(i, { side: e.target.value })
                },
                  h('option', { value: '买入' }, '买入'),
                  h('option', { value: '卖出' }, '卖出'),
                  h('option', { value: '分红' }, '分红'),
                  h('option', { value: '红利税' }, '红利税')
                )),
                h('td', null, h('input', {
                  type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: r.price,
                  onChange: (e) => setRow(i, { price: e.target.value })
                })),
                h('td', null, h('input', {
                  type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: r.qty,
                  onChange: (e) => setRow(i, { qty: e.target.value })
                })),
                h('td', null, r.fee || '—'),`

s = s.replace(oldCells, newCells)

// 3) 单条快捷卡：日期/方向/价格/数量可编辑
const oldQuick = `              h('span', null, '单条：'),
              h('select', { className: 'pos-import-select', value: rows[0].name, onChange: (e) => setRow(0, { name: e.target.value }) },
                h('option', { value: '' }, '— 选股票 —'),
                rows[0].isNew ? h('option', { key: '__new', value: rows[0].name }, '新建：' + rows[0].name) : null,
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name))
              ),
              h('span', null, rows[0].side),
              h('span', null, rows[0].price + ' × ' + rows[0].qty),`

if (!s.includes(oldQuick)) throw new Error('quick card not found')

const newQuick = `              h('span', null, '单条：'),
              h('select', { className: 'pos-import-select', value: rows[0].name, onChange: (e) => setRow(0, { name: e.target.value }) },
                h('option', { value: '' }, '— 选股票 —'),
                rows[0].isNew ? h('option', { key: '__new', value: rows[0].name }, '新建：' + rows[0].name) : null,
                stocks.map((s) => h('option', { key: s.name, value: s.name }, s.name))
              ),
              h('input', { type: 'date', className: 'pos-cell-input', style: { width: 120 }, value: rows[0].date, onChange: (e) => setRow(0, { date: e.target.value }) }),
              h('select', { className: 'pos-import-select', value: rows[0].side, onChange: (e) => setRow(0, { side: e.target.value }) },
                h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'),
                h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税')),
              h('input', { type: 'number', step: '0.01', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].price, onChange: (e) => setRow(0, { price: e.target.value }) }),
              h('span', null, '×'),
              h('input', { type: 'number', step: '1', className: 'pos-cell-input', style: { width: 80 }, value: rows[0].qty, onChange: (e) => setRow(0, { qty: e.target.value }) }),`

s = s.replace(oldQuick, newQuick)

writeFileSync(p, s, 'utf8')
console.log('modal + editable rows patched')
