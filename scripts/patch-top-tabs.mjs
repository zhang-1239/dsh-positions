import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

// 1) 页签组件
const anchor = '    /* ------------------------------------------------------------ 理论库 */'
if (!s.includes(anchor)) throw new Error('theory section anchor missing')

const tabs = `    /* ------------------------------------------------------------ 页签 */

    function PageTabs(props) {
      const { tab, onChange } = props
      return h('div', { className: 'pos-tabs' },
        h('button', {
          className: 'pos-tab' + (tab === 'positions' ? ' active' : ''),
          onClick: () => onChange && onChange('positions')
        }, '持仓成本台'),
        h('button', {
          className: 'pos-tab' + (tab === 'theory' ? ' active' : ''),
          onClick: () => onChange && onChange('theory')
        }, '理论库')
      )
    }

` + anchor

s = s.replace(anchor, tabs)

// 2) Page 接 props，标题换成页签
s = s.replace('    function Page() {', '    function Page(props) {')

const oldTitleBlock = `            h('div', null,
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
                h('h1', { className: 'pos-title' }, '持仓成本台'),
                h('button', { className: 'pos-mini', onClick: () => setTheoryOpen(true) }, '理论库')),
              h('p', { className: 'pos-sub' }, '只记你自己的持仓与成交，不含行情 · 数据目录 ' + (data.dataDir || ''))
            ),`

if (!s.includes(oldTitleBlock)) throw new Error('page title block not found')

s = s.replace(oldTitleBlock, `            h('div', null,
              h(PageTabs, { tab: 'positions', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '只记你自己的持仓与成交，不含行情 · 数据目录 ' + (data.dataDir || ''))
            ),`)

// 3) 去掉 theoryOpen 状态与弹窗
s = s.replace("      const [theoryOpen, setTheoryOpen] = useState(false)\n", '')
s = s.replace("        theoryOpen ? h(Modal, { title: '理论库', onClose: () => setTheoryOpen(false), maxWidth: 1120 }, h(TheoryPage)) : null,\n", '')

// 4) TheoryPage 接 props + 页签 + 恢复页面壳
s = s.replace('    function TheoryPage() {', '    function TheoryPage(props) {')

const oldTheoryHead = `          h('div', { className: 'pos-head', style: { marginBottom: 10 } },
            h('div', null,
              h('p', { className: 'pos-sub', style: { margin: 0 } }, '名词解释、想法、策略。策略可定义输入与规则，算出结果。')
            ),`

if (!s.includes(oldTheoryHead)) throw new Error('theory head not found')

s = s.replace(oldTheoryHead, `          h('div', { className: 'pos-head' },
            h('div', null,
              h(PageTabs, { tab: 'theory', onChange: props && props.onTab }),
              h('p', { className: 'pos-sub' }, '名词解释、想法、策略。策略可定义输入与规则，算出结果。')
            ),`)

s = s.replace(
  `      return h('div', null,
        h('style', null, CSS),
        h('div', { style: { maxHeight: '78vh', overflow: 'auto' } },`,
  `      return h('div', { className: 'pos-root' },
        h('style', null, CSS),
        h('div', { className: 'pos-wrap' },`
)

// 5) Workbench 外壳
const applyAnchor = '    function apply(ctx) {'
if (!s.includes(applyAnchor)) throw new Error('apply anchor missing')

const workbench = `    function Workbench() {
      const [tab, setTab] = useState('positions')
      return tab === 'positions' ? h(Page, { onTab: setTab }) : h(TheoryPage, { onTab: setTab })
    }

` + applyAnchor

s = s.replace(applyAnchor, workbench)
s = s.replace(
  "ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Page))",
  "ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Workbench))"
)

// 6) CSS
s = s.replace(
  '.pos-theory-layout {',
  '.pos-tabs { display:flex; gap:8px; align-items:center; }\n.pos-tab { border:none; background:none; font-size:20px; font-weight:600; color:#98a2b3; cursor:pointer; padding:0 2px 4px; }\n.pos-tab:hover { color:#2457d6; }\n.pos-tab.active { color:#1f2937; border-bottom:2px solid #2457d6; }\n.pos-theory-layout {'
)

writeFileSync(p, s, 'utf8')
console.log('top tabs + page switch patched')
