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

const problems = []
const until = async (selector) => { for (let i = 0; i < 80; i++) { if (await run(`return Boolean(document.querySelector('${selector}'))`)) return; await sleep(250) } throw new Error(`${selector}가 나타나지 않았다`) }
// 첫 실행: 묻기 전에는 아무것도 추가하지 않고, 동의하면 찾은 게임을 추가한다.
await until('.welcome')
await shot('welcome')
if ((await run('return await api.state()')).games.length) problems.push('묻기 전에 게임이 추가됐다')
await run('document.querySelector(".welcome .primary").click()')
await until('.scanned')
await sleep(500)
await shot('scanned')
const got = (await run('return await api.state()')).games.map((g) => g.preset).sort().join()
console.log('피시에서 찾은 게임:', got, '/', await run('return document.querySelector(".scanned").textContent'))
if (got !== 'arknights,genshin,limbus') problems.push(`설치된 게임 찾기: ${got}`)
if (!await run('return Boolean(document.querySelector("[data-focus=tile-steam-413150]"))')) problems.push('다른 스팀 게임이 보이지 않는다')
await run('for (const g of (await api.state()).games) await api.remove(g.id)')
const online = ['limbus', 'zenless', 'bluearchive', 'genshin', 'ananta', 'arknights', 'starrail', 'nte']
await run(`
  const { presets } = await api.state()
  for (const id of ${JSON.stringify([...online, 'azurpromilia'])}) {
    const tasks = presets.find((p) => p.id === id).tasks.filter((t) => t[2]).map(([kind, title, , task]) => ({ kind, title, task }))
    await api.add({ preset: id, name: '', key: '', config: {}, tasks })
  }
  await api.add({ preset: 'maplestory', name: '', key: 'not-a-real-key', config: {}, tasks: [] })`)
let state
for (let i = 0; i < 180; i++) {
  state = await run('return await api.state()')
  if (!state.games.some((g) => g.loading)) break
  await sleep(500)
}
for (const g of state.games) {
  const rows = g.rows.filter((r) => !r.own)
  console.log(`${g.name}: 받은 항목 ${rows.length}개${g.error ? ` · 오류: ${g.error}` : ''}`)
  for (const r of rows.slice(0, 6)) console.log(`   [${r.kind}] ${r.title}${r.end ? ` ~ ${new Date(r.end).toISOString()}` : ''}`)
  if (online.includes(g.preset) && (g.error || !g.fetchedAt)) problems.push(`${g.name}: ${g.error || '받지 못함'}`)
}
const fake = state.games.find((g) => g.preset === 'maplestory')
if (!fake.hasKey || !fake.error) problems.push('메이플스토리: 틀린 키가 저장되지 않았거나 오류를 알리지 않았다')
const found = await run('return await api.search("Stardew Valley")').catch((e) => { problems.push(`검색: ${e.message}`); return [] })
console.log('검색:', found.map((f) => f.name).join(', '))
if (!found.length) problems.push('검색 결과가 없다')
// 공식 아이콘이 실제로 받아져 그려지는지 본다.
const lettered = 'maplestory custom manual steam'.split(' ')
for (let i = 0; i < 60; i++) {
  state = await run('return await api.state()')
  if (state.presets.every((p) => p.icon || lettered.includes(p.id))) break
  await sleep(500)
}
for (const p of state.presets) if (!p.icon && !lettered.includes(p.id)) problems.push(`${p.name}: 아이콘을 받지 못했다`)
await run('document.querySelector("[data-focus=rail-all-]").click()')
await sleep(500)
const broken = await run('return [...document.querySelectorAll("img.mark")].filter((i) => !i.naturalWidth).length')
console.log('아이콘:', state.presets.filter((p) => p.icon).map((p) => p.name).join(', '))
if (broken) problems.push(`그려지지 않은 아이콘 ${broken}개`)
// 뽑기와 결제 기록, 환산
const zzz = state.games.find((g) => g.preset === 'zenless').id
await run(`await api.record('${zzz}', { kind: 'pull', date: '2026-12-01', value: '10' }); await api.record('${zzz}', { kind: 'pay', date: '2026-12-01', value: '119000' })`)
const spent = (await run('return await api.state()')).games.find((g) => g.id === zzz).gacha.total
console.log('환산:', JSON.stringify(spent))
if (spent.paid !== 119000 || spent.count !== 10 || spent.worth !== 23564) problems.push('환산 결과가 다르다')
await run('document.querySelector("[data-focus=rail-all-]").click()')
await sleep(500)
await shot('all')
await run('await api.prefs({ view: "calendar" })')
await sleep(300)
const bars = await run('return document.querySelectorAll(".bar").length')
console.log('달력에 놓인 이벤트:', bars)
if (!bars) problems.push('달력이 비어 있다')
await shot('calendar')
await run('await api.prefs({ view: "due" })')
for (const id of ['limbus', 'zenless', 'bluearchive', 'genshin', 'arknights']) {
  await run(`document.querySelector('#rail [data-theme=${id}]').click()`)
  await sleep(300)
  await shot(id)
}
await run("document.querySelector('#rail [data-theme=zenless]').click(); document.querySelectorAll('.tabs button')[1].click()")
await sleep(300)
await shot('gacha')
// ＋ 화면에서 아이콘을 눌러 빼고, 다시 눌러 기록까지 되돌린다.
await run('document.querySelector("#rail .plus").click()')
await sleep(300)
await shot('guide')
const press = async () => { await run('document.querySelector("[data-focus=tile-zenless]").click()'); await sleep(500); return (await run('return await api.state()')).games.find((g) => g.preset === 'zenless') }
if (await press()) problems.push('다시 눌러도 게임이 빠지지 않았다')
if ((await press())?.gacha.total.count !== 10) problems.push('다시 넣은 게임의 기록이 돌아오지 않았다')
await run('for (const g of (await api.state()).games) await api.remove(g.id)')
if ((await run('return await api.state()')).games.length) problems.push('게임이 지워지지 않았다')
ws.close()
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
console.log('ok')
process.exit(0)
