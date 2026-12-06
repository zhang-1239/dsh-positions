import { readFileSync, writeFileSync } from 'node:fs'

const base = 'http://127.0.0.1:62170'
const act = async (type, payload) => {
  const r = await fetch(base + '/theory/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, payload })
  })
  return await r.json()
}
const get = async () => (await fetch(base + '/theory/state')).json()

const st = await get()
const firstInbox = st.theory.inbox[0]
if (firstInbox) {
  const u = await act('updateInbox', { id: firstInbox.id, text: firstInbox.text + '（已编辑）', tag: 'term' })
  const after = u.theory.inbox.find((i) => i.id === firstInbox.id)
  console.log('编辑速记:', u.ok, after.text.slice(-6), '| tag:', after.tag)
}

const std = await act('saveStandard', {
  standard: { name: '机构趋势股标准', tag: '机构', logic: '市值>500亿 AND 换手率<5%', output: '是否机构趋势', content: '看市值、换手与均线排列', note: '' }
})
const saved = std.theory.standards.find((x) => x.name === '机构趋势股标准')
console.log('标准字段:', std.ok, '| output:', saved.output, '| content:', saved.content)
