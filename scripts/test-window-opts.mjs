const res = await fetch('http://127.0.0.1:51214/positions/action', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    type: 'setChart',
    payload: { name: '宝信软件', chart: { primary: 'cost', primaryType: 'line', secondary: 'none', secondaryType: 'bar', windowSize: 45, workdays: true } }
  })
})
const json = await res.json()
console.log(JSON.stringify(json.state.charts['宝信软件']))
