import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

const old = `    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: () => '持仓成本台' }, Icon)
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
      )
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: 'theory', order: 9, label: () => '理论库' }, TheoryIcon)
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: 'theory' }, () => h(TheoryPage))
      )
    }`

if (!s.includes(old)) throw new Error('apply block not found')

const neu = `    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () => {
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: () => '持仓成本台' }, Icon)
        ctx.slots.register({ name: 'sidebar.panellist', id: 'theory', order: 9, label: () => '理论库' }, TheoryIcon)
      })
      ctx.slots.inject('main', () => {
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
        ctx.slots.register({ name: 'main', key: 'theory' }, () => h(TheoryPage))
      })
    }`

s = s.replace(old, neu)
writeFileSync(p, s, 'utf8')
console.log('single inject with two panels')
