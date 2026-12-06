const base = 'http://127.0.0.1:62170'
const st = await (await fetch(base + '/theory/state')).json()
const list = st.theory.standards
console.log('标准数:', list.length)
list.slice(-3).forEach((s) => console.log(JSON.stringify({ name: s.name, output: s.output, content: s.content })))
