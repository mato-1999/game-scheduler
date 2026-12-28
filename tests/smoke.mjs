// 설치된 프로그램을 실제로 띄워 게임을 추가하고, 진짜 API에서 받아 오는지 본다.
// 사용: node tests/smoke.mjs <디버그 포트> <화면을 저장할 폴더>
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const [port, dir] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let target
for (let i = 0; i < 60 && !target; i++) {
  target = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.url.startsWith('app://scheduler')), () => null)
  if (!target) await sleep(500)
}
if (!target) throw new Error('프로그램이 뜨지 않았다')
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no })
let n = 0
const wait = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); wait.delete(m.id) }
const send = (method, params = {}) => new Promise((ok) => { const id = ++n; wait.set(id, ok); ws.send(JSON.stringify({ id, method, params })) })
const run = async (code) => {
  const { result } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
const shot = async (name) => writeFileSync(path.join(dir, `smoke-${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))

for (let i = 0; i < 40 && !await run('return Boolean(document.querySelector(".tile"))'); i++) await sleep(250)
const online = ['limbus', 'zenless', 'bluearchive', 'genshin', 'ananta', 'arknights', 'starrail', 'warframe']
await run(`
  const { presets } = await api.state()
  for (const id of ${JSON.stringify([...online, 'azurpromilia'])}) {
    const tasks = presets.find((p) => p.id === id).tasks.filter((t) => t[2]).map(([kind, title, , task]) => ({ kind, title, task }))
    await api.add({ preset: id, name: '', key: '', config: {}, tasks })
  }
  await api.add({ preset: 'lostark', name: '', key: 'not-a-real-key', config: {}, tasks: [] })`)
let state
for (let i = 0; i < 180; i++) {
  state = await run('return await api.state()')
  if (!state.games.some((g) => g.loading)) break
  await sleep(500)
}
const problems = []
for (const g of state.games) {
  const rows = g.rows.filter((r) => !r.own)
  console.log(`${g.name}: 받은 항목 ${rows.length}개${g.error ? ` · 오류: ${g.error}` : ''}`)
  for (const r of rows.slice(0, 6)) console.log(`   [${r.kind}] ${r.title}${r.end ? ` ~ ${new Date(r.end).toISOString()}` : ''}`)
  if (online.includes(g.preset) && (g.error || !g.fetchedAt)) problems.push(`${g.name}: ${g.error || '받지 못함'}`)
}
const fake = state.games.find((g) => g.preset === 'lostark')
if (!fake.hasKey || !fake.error) problems.push('로스트아크: 틀린 키가 저장되지 않았거나 오류를 알리지 않았다')
const found = await run('return await api.search("Stardew Valley")').catch((e) => { problems.push(`검색: ${e.message}`); return [] })
console.log('검색:', found.map((f) => f.name).join(', '))
if (!found.length) problems.push('검색 결과가 없다')
await run('document.querySelector("#rail button").click()')
await sleep(500)
await shot('all')
for (const id of ['limbus', 'zenless', 'bluearchive', 'genshin', 'arknights']) {
  await run(`document.querySelector('#rail [data-theme=${id}]').click()`)
  await sleep(300)
  await shot(id)
}
await run('for (const g of (await api.state()).games) await api.remove(g.id)')
if ((await run('return await api.state()')).games.length) problems.push('게임이 지워지지 않았다')
ws.close()
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
console.log('ok')
process.exit(0)
