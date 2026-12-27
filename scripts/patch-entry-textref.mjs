import { readFileSync, writeFileSync } from 'node:fs'

const p = 'D:\\PositionsWorkbench\\plugin\\client.js'
let s = readFileSync(p, 'utf8')

s = s.replace(
  "      const [text, setText] = useState('')\n      const [rows, setRows] = useState([])",
  "      const [text, setText] = useState('')\n      const textRef = useRef('')\n      textRef.current = text\n      const [rows, setRows] = useState([])"
)

s = s.replace(
  "          const baseText = String(text || '').trim()",
  "          const baseText = String(textRef.current || '').trim()"
)

writeFileSync(p, s, 'utf8')
console.log('text ref added for paste append')
