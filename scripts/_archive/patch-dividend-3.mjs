import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 表单：分红/红利税用单一金额输入
const oldFormInputs = `            h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: form.side === '分红' ? '每股分红' : '价格', value: form.price,
              onChange: (e) => setForm(Object.assign({}, form, { price: e.target.value })) }),
            h('input', { className: 'pos-input num', type: 'number', step: '1', placeholder: form.side === '分红' ? '股数' : '数量', value: form.qty,
              onChange: (e) => setForm(Object.assign({}, form, { qty: e.target.value })) }),
            form.side === '分红'
              ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, '红利税按持股期自动估算')
              : h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '费用(可空)', value: form.fee,
                  onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value })) }),`

if (!s.includes(oldFormInputs)) throw new Error('form inputs not found')

const newFormInputs = `            form.side === '分红' || form.side === '红利税'
              ? h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '金额', value: form.fee,
                  onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value })) })
              : h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '价格', value: form.price,
                  onChange: (e) => setForm(Object.assign({}, form, { price: e.target.value })) }),
            form.side === '分红' || form.side === '红利税'
              ? h('span', { className: 'pos-muted', style: { fontSize: 11 } }, form.side === '分红' ? '分红到账金额（会摊薄成本）' : '红利税金额（会增加成本）')
              : h('input', { className: 'pos-input num', type: 'number', step: '1', placeholder: '数量', value: form.qty,
                  onChange: (e) => setForm(Object.assign({}, form, { qty: e.target.value })) }),
            form.side === '分红' || form.side === '红利税'
              ? null
              : h('input', { className: 'pos-input num', type: 'number', step: '0.01', placeholder: '费用(可空)', value: form.fee,
                  onChange: (e) => setForm(Object.assign({}, form, { fee: e.target.value })) }),`

s = s.replace(oldFormInputs, newFormInputs)

// 2) 方向下拉加「红利税」
s = s.replace(
  "h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'), h('option', { value: '分红' }, '分红')),",
  "h('option', { value: '买入' }, '买入'), h('option', { value: '卖出' }, '卖出'), h('option', { value: '分红' }, '分红'), h('option', { value: '红利税' }, '红利税')),"
)

// 3) 新增时按金额提交
const oldAdd = `        const payload = { name: form.name.trim(), date: form.date || today(), side: form.side, price: form.price, qty: form.qty }
        if (form.side !== '分红' && form.fee !== '') payload.feeOverride = form.fee`

if (!s.includes(oldAdd)) throw new Error('addTrade payload not found')

const newAdd = `        const dividend = form.side === '分红' || form.side === '红利税'
        const payload = dividend
          ? { name: form.name.trim(), date: form.date || today(), side: form.side, amount: form.fee }
          : { name: form.name.trim(), date: form.date || today(), side: form.side, price: form.price, qty: form.qty }
        if (!dividend && form.fee !== '') payload.feeOverride = form.fee`

s = s.replace(oldAdd, newAdd)

// 4) 导入时按金额提交
const oldImp = `              const payload = { name: r.name, date: r.date, side: r.side, price: r.price, qty: r.qty }
              if (r.fee !== '' && r.side !== '分红') payload.feeOverride = r.fee`

if (!s.includes(oldImp)) throw new Error('import payload not found')

const newImp = `              const dividend = r.side === '分红' || r.side === '红利税'
              const payload = dividend
                ? { name: r.name, date: r.date, side: r.side, amount: r.amount }
                : { name: r.name, date: r.date, side: r.side, price: r.price, qty: r.qty }
              if (!dividend && r.fee !== '') payload.feeOverride = r.fee`

s = s.replace(oldImp, newImp)

// 5) 快速入账也要带金额
s = s.replace(
  "h('button', { className: 'pos-btn primary', disabled: !rows[0].name || busy, onClick: () => onImport(rows) }, '直接入账')",
  "h('button', { className: 'pos-btn primary', disabled: !rows[0].name || busy, onClick: () => onImport(rows) }, '直接入账')"
)

writeFileSync(p, s, 'utf8')
console.log('form + payload patched')
