import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 去掉侧边栏与独立 main 注册
const oldApply = `    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () => {
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: () => '持仓成本台' }, Icon)
        ctx.slots.register({ name: 'sidebar.panellist', id: 'theory', order: 9, label: () => '理论库' }, TheoryIcon)
      })
      ctx.slots.inject('main', () => {
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
        ctx.slots.register({ name: 'main', key: 'theory' }, () => h(TheoryPage))
      })
    }`

if (!s.includes(oldApply)) throw new Error('apply block not found')

const newApply = `    function apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: () => '持仓成本台' }, Icon)
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))
      )
    }`

s = s.replace(oldApply, newApply)

// 2) TheoryPage 支持嵌入弹窗（去掉外层页面壳与重复标题）
const oldReturn = `      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        h('div', { className: 'pos-wrap' },
          h('div', { className: 'pos-head' },
            h('div', null,
              h('h1', { className: 'pos-title' }, '理论库'),
              h('p', { className: 'pos-sub' }, '名词解释、想法、策略。策略可定义输入与规则，算出结果。')
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-btn', onClick: () => newItem('term') }, '+ 名词'),
              h('button', { className: 'pos-btn', onClick: () => newItem('idea') }, '+ 想法'),
              h('button', { className: 'pos-btn primary', onClick: () => newItem('strategy') }, '+ 策略')
            )
          ),`

if (!s.includes(oldReturn)) throw new Error('theory return not found')

const newReturn = `      return h('div', null,
        h('style', null, CSS),
        h('div', { style: { maxHeight: '78vh', overflow: 'auto' } },
          h('div', { className: 'pos-head', style: { marginBottom: 10 } },
            h('div', null,
              h('p', { className: 'pos-sub', style: { margin: 0 } }, '名词解释、想法、策略。策略可定义输入与规则，算出结果。')
            ),
            h('div', { className: 'pos-head-actions' },
              h('button', { className: 'pos-btn', onClick: () => newItem('term') }, '+ 名词'),
              h('button', { className: 'pos-btn', onClick: () => newItem('idea') }, '+ 想法'),
              h('button', { className: 'pos-btn primary', onClick: () => newItem('strategy') }, '+ 策略')
            )
          ),`

s = s.replace(oldReturn, newReturn)

// TheoryPage 结束时少一层 pos-wrap 的闭合（原来 div.pos-wrap 已去掉）
const oldTail = `            )
          )
        )
      )
    }

    function apply(ctx) {`
if (!s.includes(oldTail)) throw new Error('theory tail not found')
s = s.replace(oldTail, `            )
          )
        )
    }

    function apply(ctx) {`)

// 3) 标题旁加入口 + 状态 + 弹窗
const oldTitle = `              h('h1', { className: 'pos-title' }, '持仓成本台'),`
if (!s.includes(oldTitle)) throw new Error('title not found')
s = s.replace(oldTitle, `              h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
                h('h1', { className: 'pos-title' }, '持仓成本台'),
                h('button', { className: 'pos-mini', onClick: () => setTheoryOpen(true) }, '理论库')),`)

s = s.replace(
  "      const [dataOpen, setDataOpen] = useState(false)",
  "      const [dataOpen, setDataOpen] = useState(false)\n      const [theoryOpen, setTheoryOpen] = useState(false)"
)

s = s.replace(
  "        dataOpen ? h(DataModal, {",
  "        theoryOpen ? h(Modal, { title: '理论库', onClose: () => setTheoryOpen(false), maxWidth: 1120 }, h(TheoryPage)) : null,\n        dataOpen ? h(DataModal, {"
)

writeFileSync(p, s, 'utf8')
console.log('theory moved into holdings modal')
