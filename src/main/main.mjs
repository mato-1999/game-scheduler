// 트레이에 머무르다 할 일 팝업을 띄우는 프로그램의 바깥 틀. 인터넷 연결과 키는 모두 여기서만 다룬다.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, protocol, safeStorage, screen, session, shell, Tray } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findLists } from '../core/custom.mjs'
import { merge, readRate, readRecord, summary } from '../core/gacha.mjs'
import { loadPlayer } from '../core/hoyolab.mjs'
import { hoyoPulls, yostarPlayer, yostarPulls } from '../core/pulls.mjs'
import { ApiError, customRequest, PRESETS, searchSteam } from '../core/providers.mjs'
import { build, prune, remaining, resetOf } from '../core/tasks.mjs'
import { lastReset, nextReset } from '../core/time.mjs'
import { Icons } from './icons.mjs'
import { findInstalled } from './installed.mjs'
import { Store } from './store.mjs'

const ORIGIN = 'app://scheduler'
const ROOT = path.join(import.meta.dirname, '..')
const ICON = path.join(ROOT, '..', 'build', 'icon.png')
const MINUTE = 60_000
const MAX_BYTES = 60 * 1024 * 1024
const HIDDEN = '--hidden'

let store, icons, win, tray, quitting = false
const busy = new Set()

// 게임 정보를 받아올 때 말고는 스스로 인터넷에 연결하지 않게 한다.
for (const s of ['disable-background-networking', 'disable-component-update']) app.commandLine.appendSwitch(s)
// 맞춤법 사전도 받지 않는다.
app.on('session-created', (s) => s.setSpellCheckerEnabled(false))
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }])

// ── 인터넷 ──────────────────────────────────────────────
// 개발 중에만 실제 API 대신 견본 응답을 쓸 수 있다.
let request = (url, init, from) => (from ? from.fetch(url, init) : net.fetch(url, init))
if (!app.isPackaged && process.env.GS_FAKE) request = (await import(pathToFileURL(path.resolve(process.env.GS_FAKE)).href)).default

const WORDS = { 401: 'API 키가 맞지 않아요.', 403: '이 키로는 볼 수 없어요. 키와 권한을 확인해 주세요.', 404: '주소를 찾을 수 없어요.', 429: '요청이 너무 많아요. 잠시 뒤 다시 시도해요.' }
async function getText(url, headers, from, init = {}) {
  const secret = Object.keys(headers).some((h) => h !== 'accept')
  let r
  try {
    // 키를 실은 요청은 다른 곳으로 넘겨지지 않게 한다.
    r = await request(url, { headers, redirect: secret ? 'error' : 'follow', credentials: from ? 'include' : 'omit', signal: AbortSignal.timeout(60_000), ...init }, from)
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? '응답이 너무 늦어요.' : '서버에 연결하지 못했어요. 인터넷과 주소를 확인해 주세요.')
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '')
    let detail = ''
    try { const b = JSON.parse(body); detail = b.error?.message ?? b.text ?? b.message ?? '' } catch { /* 설명이 없는 응답 */ }
    throw new ApiError(WORDS[r.status] ?? `서버가 ${r.status} 오류를 보냈어요.${detail ? ` (${String(detail).slice(0, 120)})` : ''}`, r.status)
  }
  if (Number(r.headers.get('content-length')) > MAX_BYTES) throw new Error('응답이 너무 커요.')
  const text = await r.text()
  if (text.length > MAX_BYTES) throw new Error('응답이 너무 커요.')
  return text
}
async function get(url, headers, from, init) {
  const text = await getText(url, headers, from, init)
  try { return JSON.parse(text) } catch { throw new Error('응답이 JSON이 아니에요. 주소를 확인해 주세요.') }
}

// ── 계정 ────────────────────────────────────────────────
// 로그인은 공식 사이트 창에서 사람이 직접 한다. 비밀번호는 보지 않고, 로그인 상태는 이 프로그램의 별도 저장 공간에만 남는다.
const ACCOUNTS = {
  hoyolab: { title: 'HoYoLAB 로그인', url: 'https://www.hoyolab.com/home', ready: async () => Boolean(await hoyoUser()) },
  yostar: { title: 'Yostar 계정 센터 로그인', url: 'https://account.yostar.kr/', ready: () => yostarPlayer(from('yostar')).then(() => true, () => false) },
}
const jar = (account) => session.fromPartition(`persist:${account}`)
const from = (account) => (url, headers) => get(url, headers, jar(account))
const accountOf = (g) => PRESETS[g.preset].account

const hoyoCookies = () => jar('hoyolab').cookies.get({ domain: 'hoyolab.com' })
async function hoyoUser() {
  const cookies = await hoyoCookies()
  const value = (...names) => cookies.find((c) => names.includes(c.name) && c.value)?.value ?? ''
  return value('ltoken_v2', 'ltoken') ? value('ltuid_v2', 'ltuid', 'account_id_v2') : ''
}
/** 뽑기 기록 조회용 임시 키를 받는 주소만 다른 도메인이라, 필요한 쿠키를 그 요청에만 싣는다. */
async function hoyoPost(url, body) {
  const cookie = (await hoyoCookies()).filter((c) => ['cookie_token_v2', 'account_mid_v2', 'account_id_v2'].includes(c.name)).map((c) => `${c.name}=${c.value}`).join('; ')
  return get(url, { cookie, 'content-type': 'application/json' }, jar('hoyolab'), { method: 'POST', body: JSON.stringify(body), credentials: 'omit' })
}

let loginWindow = null
/** 로그인이 끝나거나 창을 닫을 때까지 기다린다. */
function login(account) {
  if (loginWindow) { loginWindow.focus(); return Promise.resolve(false) }
  const { title, url, ready } = ACCOUNTS[account]
  return new Promise((resolve) => {
    const options = { autoHideMenuBar: true, webPreferences: { partition: `persist:${account}`, sandbox: true, contextIsolation: true, nodeIntegration: false } }
    loginWindow = new BrowserWindow({ width: 1000, height: 760, title, icon: ICON, ...options })
    const w = loginWindow
    let ok = false
    const timer = setInterval(async () => {
      if (ok || !await ready().catch(() => false)) return
      ok = true
      if (!w.isDestroyed()) w.close()
    }, 2000)
    w.webContents.setWindowOpenHandler(({ url: u }) => (URL.canParse(u) && new URL(u).protocol === 'https:' ? { action: 'allow', overrideBrowserWindowOptions: options } : { action: 'deny' }))
    w.on('closed', () => { clearInterval(timer); loginWindow = null; resolve(ok) })
    void w.loadURL(url).catch(() => {})
  })
}

const LIVE_EVERY = 3 * MINUTE
async function loadLive(game) {
  if (!game.linked || !PRESETS[game.preset].player || busy.has(`live/${game.id}`)) return
  busy.add(`live/${game.id}`)
  push()
  const now = Date.now()
  try {
    const { player, items } = await loadPlayer(game.preset, { get: from('hoyolab'), user: await hoyoUser(), now })
    // 불러오는 동안 연결을 끊었으면 버린다.
    if (game.linked) game.live = { player, items, at: now, tried: now, error: '' }
  } catch (e) {
    if (game.linked) game.live = { ...game.live, tried: now, error: e.message }
  } finally {
    busy.delete(`live/${game.id}`)
  }
  store.save()
  push()
}

const PULLS_EVERY = 5 * MINUTE
/** 연결한 계정의 뽑기 기록과 결제를 받아 합친다. */
async function loadPulls(game) {
  if (!game.linked || busy.has(`pulls/${game.id}`)) return
  busy.add(`pulls/${game.id}`)
  push()
  const now = Date.now()
  const gacha = game.gacha ??= {}
  try {
    const known = new Set([...(gacha.pulls ?? []), ...(gacha.pays ?? [])].map((x) => x.id).concat(gacha.gone ?? []))
    const found = accountOf(game) === 'yostar'
      ? await yostarPulls({ get: from('yostar'), known })
      : await hoyoPulls(game.preset, { get: from('hoyolab'), post: hoyoPost, plain: (u) => get(u, {}), user: await hoyoUser(), now, known })
    // 불러오는 동안 연결을 끊었으면 버린다.
    if (game.linked) { merge(gacha, found); Object.assign(gacha, { syncedAt: Date.now(), triedAt: now, error: '' }) }
  } catch (e) {
    Object.assign(gacha, { triedAt: now, error: e.message })
  } finally {
    busy.delete(`pulls/${game.id}`)
  }
  store.save()
  push()
}

// ── 불러오기 ────────────────────────────────────────────
async function load(game) {
  const preset = PRESETS[game.preset]
  if (!preset.load || busy.has(game.id)) return
  busy.add(game.id)
  push()
  const { secret } = game
  const config = JSON.stringify(game.config)
  try {
    const key = store.key(game)
    if (preset.needsKey && !key) throw new Error('API 키를 넣어 주세요.')
    const items = await preset.load({ get, getText, key, config: game.config, now: Date.now(), reset: resetOf(game) })
    // 불러오는 동안 설정이 바뀌었으면 옛 결과를 버리고 다시 불러온다.
    if (game.secret !== secret || JSON.stringify(game.config) !== config) game.triedAt = 0
    else Object.assign(game, { items, fetchedAt: Date.now(), triedAt: Date.now(), error: '' })
  } catch (e) {
    Object.assign(game, { error: e.message, triedAt: Date.now() })
  } finally {
    busy.delete(game.id)
  }
  if (!store.data.games.includes(game)) return
  store.save()
  push()
  if (!game.triedAt) await load(game)
}

function refresh(force) {
  const now = Date.now()
  return Promise.all(store.data.games.filter((g) => {
    const crossed = (g.fetchedAt ?? 0) < lastReset(resetOf(g), 'daily', now)
    // 실패했거나 초기화가 막 지났으면 조금 더 자주 본다.
    const wait = g.error || crossed ? 5 * MINUTE : PRESETS[g.preset].every ?? 10 * MINUTE
    return force || now - (g.triedAt ?? 0) >= wait
  }).map(load).concat(
    store.data.games.filter((g) => force || now - (g.live?.tried ?? 0) >= LIVE_EVERY).map(loadLive),
    store.data.games.filter((g) => force || now - (g.gacha?.triedAt ?? 0) >= PULLS_EVERY).map(loadPulls),
  ))
}

// ── 화면에 보낼 내용 ─────────────────────────────────────
function view() {
  const now = Date.now()
  const { games, away, prefs } = store.data
  return {
    now, prefs, away: away.map((g) => ({ id: g.id, preset: g.preset, name: g.name, config: { app: g.config.app }, icon: icons.url(g.preset, g.config.app) })), canAutoStart: process.platform === 'win32' && app.isPackaged,
    presets: Object.entries(PRESETS).map(([id, p]) => ({
      id, name: p.name, mark: p.mark, featured: Boolean(p.featured), gives: p.gives, about: p.about, terms: p.terms ?? {}, page: p.page ?? '', alias: p.alias ?? '', player: Boolean(p.player), account: p.account ?? '', icon: icons.url(id), auto: Boolean(p.auto), added: Boolean(p.added),
      needsKey: Boolean(p.needsKey), keyLabel: p.keyLabel ?? '', keyUrl: p.keyUrl ?? '', credit: p.credit ?? '', fields: p.fields ?? [], tasks: p.tasks, online: Boolean(p.load),
    })),
    games: games.map((g) => {
      const rows = build(g, now)
      return {
        id: g.id, preset: g.preset, name: g.name, icon: icons.url(g.preset, g.config.app), config: g.config, hasKey: Boolean(g.secret), error: g.error ?? '', loading: ['', 'live/', 'pulls/'].some((k) => busy.has(k + g.id)), linked: Boolean(g.linked), player: g.live?.player ?? '', liveAt: g.live?.at ?? 0, liveError: g.live?.error ?? '', fetchedAt: g.fetchedAt ?? 0,
        tasks: (g.tasks ?? []).map(({ id, title, kind }) => ({ id, title, kind })),
        gacha: { ...summary(g, now), loading: busy.has(`pulls/${g.id}`), syncedAt: g.gacha?.syncedAt ?? 0, error: (g.linked && g.gacha?.error) || '' },
        rows, left: remaining(rows), resets: { daily: nextReset(resetOf(g), 'daily', now), weekly: nextReset(resetOf(g), 'weekly', now) },
      }
    }),
  }
}
function push() {
  if (!win || win.isDestroyed()) return
  const v = view()
  win.webContents.send('state', v)
  tray?.setToolTip(`게임 스케줄러 · 남은 할 일 ${v.games.reduce((n, g) => n + g.left, 0)}개`)
}

// ── 창 ──────────────────────────────────────────────────
function createWindow() {
  const [width, height] = [420, 660]
  win = new BrowserWindow({
    width, height, minWidth: 380, minHeight: 440, show: false, frame: false, title: '게임 스케줄러', icon: ICON, backgroundColor: '#ffffff', maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  const b = store.data.prefs.bounds
  const seen = b && screen.getAllDisplays().some(({ workArea: w }) => b.x + b.width > w.x + 60 && b.x < w.x + w.width - 60 && b.y >= w.y - 10 && b.y < w.y + w.height - 60)
  if (seen) win.setBounds(b)
  else {
    const w = screen.getPrimaryDisplay().workArea
    win.setPosition(w.x + w.width - width - 16, w.y + w.height - height - 16)
  }
  win.setAlwaysOnTop(store.data.prefs.pinned)
  const keep = () => { store.data.prefs.bounds = win.getBounds(); store.save() }
  win.on('close', (e) => {
    keep()
    if (!quitting) { e.preventDefault(); win.hide() }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  void win.loadURL(`${ORIGIN}/ui/index.html`)
}

/** 게임 중일 수 있으니 저절로 뜰 때는 입력을 가로채지 않는다. */
function popup(byHand) {
  if (byHand) { win.show(); win.focus() } else win.showInactive()
  void refresh(false)
}

// ── 초기화와 알림 시각 ───────────────────────────────────
let last = Date.now()
function tick() {
  const now = Date.now()
  const { games, prefs } = store.data
  const crossed = games.some((g) => lastReset(resetOf(g), 'daily', now) > last)
  let remind = false
  if (/^\d{2}:\d{2}$/.test(prefs.remindAt)) {
    const [h, m] = prefs.remindAt.split(':').map(Number)
    const at = new Date(now).setHours(h, m, 0, 0)
    remind = at > last && at <= now && view().games.some((g) => g.left)
  }
  last = now
  if (crossed || remind) popup(false)
  void refresh(false)
  push()
}

// ── 화면의 요청 ─────────────────────────────────────────
const ours = (e) => e.senderFrame !== null && e.senderFrame === win?.webContents.mainFrame && e.senderFrame.url.startsWith(`${ORIGIN}/`)
function handle(name, f) {
  ipcMain.handle(name, async (e, ...a) => {
    if (!ours(e)) return { error: '거절했어요.' }
    try { return { value: await f(...a) } } catch (x) { return { error: x.message } }
  })
}
const done = () => { store.save(); push() }
const text = (v, n) => String(v ?? '').trim().slice(0, n)

function readTask(t) {
  const title = text(t?.title, 100)
  if (!title || !['daily', 'weekly', 'event'].includes(t.kind)) throw new Error('할 일의 이름을 적어 주세요.')
  const end = t.kind === 'event' && /^\d{4}-\d{2}-\d{2}$/.test(t.end ?? '') ? new Date(`${t.end}T23:59:59`).getTime() : null
  return { id: randomUUID(), title, kind: t.kind, end, ...(t.task ? { task: text(t.task, 30) } : {}) }
}
function readConfig(preset, c = {}) {
  if (preset === 'steam' || preset === 'manual') {
    if (preset === 'steam' && !/^\d{1,10}$/.test(c.app)) throw new Error('스팀 게임을 다시 골라 주세요.')
    return { resetAt: text(c.resetAt, 5), ...(preset === 'steam' ? { app: c.app } : {}) }
  }
  if (preset !== 'custom') return Object.fromEntries((PRESETS[preset].fields ?? []).map((f) => [f.id, text(c[f.id], 300)]))
  const config = { url: text(c.url, 2000), header: text(c.header, 100), kind: text(c.kind, 10), resetAt: text(c.resetAt, 5) }
  customRequest(config, '')
  if (c.map?.fields?.title) {
    const roles = ['title', 'start', 'end', 'done', 'link'].filter((r) => c.map.fields[r])
    config.map = { path: text(c.map.path, 300), fields: Object.fromEntries(roles.map((r) => [r, text(c.map.fields[r], 100)])) }
  }
  return config
}

handle('state', view)
/** 같은 게임을 찾는다. 직접 추가한 게임은 id로, 스팀 게임은 스팀 번호로 구별한다. */
const same = ({ id, preset, app }) => (g) => (id ? g.id === id : g.preset === preset && (preset === 'steam' ? g.config.app === app : !PRESETS[preset].added))

function add({ preset, name, config, key, tasks }) {
  if (!Object.hasOwn(PRESETS, preset)) throw new Error('고를 수 없는 게임이에요.')
  if (store.data.games.some(same({ preset, app: config?.app }))) throw new Error('이미 추가한 게임이에요.')
  const game = { id: randomUUID(), preset, name: text(name, 40) || PRESETS[preset].name, config: readConfig(preset, config), checks: {}, items: [], tasks: (tasks ?? PRESETS[preset].tasks.filter((t) => t[2]).map(([kind, title, , task]) => ({ kind, title, task }))).map(readTask) }
  if (text(key, 4000)) game.secret = store.seal(text(key, 4000))
  store.data.games.push(game)
  done()
  void load(game)
  void loadIcons()
  return game.id
}
handle('add', add)
/** 아이콘을 누를 때마다 넣고 뺀다. 뺀 게임은 기록을 지닌 채 away에 두었다가 다시 넣을 때 그대로 되돌린다. */
handle('toggle', (want) => {
  const { data } = store
  const on = data.games.find(same(want))
  const off = data.away.find(same(want))
  if (!on && !off) {
    if (PRESETS[want.preset]?.needsKey) return 'key'
    add({ preset: want.preset, name: want.name, config: { app: want.app, resetAt: '05:00' } })
    return 'on'
  }
  const [from, to] = on ? [data.games, data.away] : [data.away, data.games]
  to.push(...from.splice(from.indexOf(on ?? off), 1))
  done()
  if (off) void refresh(false)
  return on ? 'off' : 'on'
})
/** 첫 실행 때의 물음에 답했다. 다시 묻지 않는다. */
handle('asked', () => { store.data.prefs.asked = true; done() })
/** 동의를 받은 뒤 화면이 부른다. 찾은 게임을 추가하고 결과를 알려 준다. 사람이 뺀 게임은 다시 넣지 않는다. */
handle('scan', async () => {
  store.data.prefs.asked = true
  const { presets, others } = await findInstalled()
  const { games, away } = store.data
  const fresh = presets.filter((preset) => ![...games, ...away].some(same({ preset })))
  const [keyed, ready] = [fresh.filter((p) => PRESETS[p].needsKey), fresh.filter((p) => !PRESETS[p].needsKey)]
  for (const preset of ready) add({ preset })
  done()
  return { found: presets.length, added: ready.map((p) => PRESETS[p].name), keyed: keyed.map((p) => PRESETS[p].name), others }
})
handle('save', (id, { name, config, key }) => {
  const g = store.game(id)
  const next = readConfig(g.preset, config)
  if (text(key, 4000)) g.secret = store.seal(text(key, 4000))
  // 주소가 바뀌면 옛 키를 새 주소로 보내지 않는다.
  else if (g.preset === 'custom' && new URL(next.url).origin !== new URL(g.config.url).origin) delete g.secret
  g.name = text(name, 40) || g.name
  g.config = next
  done()
  void load(g)
})
/** 기록과 키까지 완전히 지운다. */
handle('remove', async (id) => {
  const gone = store.game(id)
  store.data.games = store.data.games.filter((g) => g !== gone)
  await unlink(gone)
})
/** 계정을 연결한다. 한 번 로그인하면 추가해 둔 호요버스 게임에 함께 쓰인다. */
handle('link', async (id) => {
  const game = store.game(id)
  const account = accountOf(game)
  if (!account) throw new Error('계정을 연결할 수 없는 게임이에요.')
  // 풀린 로그인이 남아 있으면 로그인 창이 바로 닫히므로 먼저 지운다.
  if ([game.live?.error, game.gacha?.error].some((e) => /다시 연결해/.test(e ?? ''))) await jar(account).clearStorageData()
  if (!await ACCOUNTS[account].ready() && !await login(account)) return false
  const games = store.data.games.filter((g) => accountOf(g) === account && (g.id === id || !g.unlinked))
  for (const g of games) { g.linked = true; delete g.unlinked }
  done()
  void Promise.all(games.flatMap((g) => [loadLive(g), loadPulls(g)]))
  return true
})
/** 받아 둔 뽑기와 결제 기록은 남긴다. */
async function unlink(game) {
  Object.assign(game, { linked: false, unlinked: true, live: undefined })
  // 쓰는 게임이 없으면 로그인 상태도 지운다.
  const account = accountOf(game)
  if (account && ![...store.data.games, ...store.data.away].some((g) => g.linked && accountOf(g) === account)) await jar(account).clearStorageData()
  done()
}
handle('unlink', (id) => unlink(store.game(id)))
handle('record', (id, r) => {
  const gacha = store.game(id).gacha ??= {}
  const x = { id: randomUUID(), ...readRecord(r, Date.now()) }
  ;(gacha[r.kind === 'pull' ? 'hands' : 'pays'] ??= []).push(x)
  done()
})
/** 자동으로 받은 결제의 금액을 고친다. */
handle('price', (id, pay, won) => {
  const p = store.game(id).gacha?.pays?.find((x) => x.id === pay)
  if (!p || !(won >= 0 && won <= 1e9)) throw new Error('금액을 확인해 주세요.')
  p.won = Math.round(won)
  done()
})
handle('removeRecord', (id, record) => {
  const gacha = store.game(id).gacha ??= {}
  if (gacha.pays?.find((x) => x.id === record)?.auto) (gacha.gone ??= []).push(record)
  for (const k of ['hands', 'pays']) gacha[k] = (gacha[k] ?? []).filter((x) => x.id !== record)
  done()
})
handle('rate', (id, rate) => {
  const gacha = store.game(id).gacha ??= {}
  if (rate) gacha.rate = readRate(rate)
  else delete gacha.rate
  done()
})
handle('search', async (term) => {
  const found = await searchSteam(text(term, 60), get)
  const known = new Set(Object.values(PRESETS).map((p) => p.steam).filter(Boolean))
  return found.filter((f) => !known.has(f.app))
})
handle('move', (id, by) => {
  const { games } = store.data
  const from = games.indexOf(store.game(id))
  const to = from + Math.sign(by)
  if (to < 0 || to >= games.length) return
  games.splice(to, 0, ...games.splice(from, 1))
  done()
})
handle('check', (id, key, on) => {
  const g = store.game(id)
  g.checks = prune(g.checks, Date.now())
  if (on) g.checks[text(key, 1000)] = Date.now()
  else delete g.checks[text(key, 1000)]
  done()
})
handle('task', (id, t) => { (store.game(id).tasks ??= []).push(readTask(t)); done() })
handle('removeTask', (id, task) => { const g = store.game(id); g.tasks = g.tasks.filter((t) => t.id !== task); done() })
handle('refresh', () => refresh(true).then(() => null))
handle('preview', async (config, key, id) => {
  const c = readConfig('custom', config)
  const old = id ? store.game(id) : null
  const same = old?.config.url && new URL(old.config.url).origin === new URL(c.url).origin
  const r = customRequest(c, text(key, 4000) || (same ? store.key(old) : ''))
  const data = await get(r.url, r.headers)
  const lists = findLists(data).slice(0, 12)
  if (!lists.length) throw new Error('응답에서 제목이 들어 있는 목록을 찾지 못했어요.')
  return lists.map((l) => ({ ...l, sample: l.path.split('.').filter(Boolean).reduce((v, k) => v[k], data).slice(0, 3).map((x) => Object.fromEntries(l.keys.map((k) => [k, x?.[k] === null || typeof x?.[k] === 'object' ? '' : String(x?.[k] ?? '').slice(0, 80)]))) }))
})
handle('prefs', (p) => {
  const { prefs } = store.data
  if (typeof p.pinned === 'boolean') { prefs.pinned = p.pinned; win.setAlwaysOnTop(p.pinned) }
  if (['due', 'calendar', 'games'].includes(p.view)) prefs.view = p.view
  if (typeof p.remindAt === 'string') prefs.remindAt = text(p.remindAt, 5)
  if (typeof p.autoStart === 'boolean' && process.platform === 'win32' && app.isPackaged) {
    prefs.autoStart = p.autoStart
    app.setLoginItemSettings({ openAtLogin: p.autoStart, args: [HIDDEN] })
  }
  done()
})
handle('open', (url) => { if (URL.canParse(url) && new URL(url).protocol === 'https:') return shell.openExternal(url) })
handle('hide', () => win.close())

const loadIcons = () => icons.load(store.data.games.map((g) => g.config.app).filter(Boolean)).then((changed) => { if (changed) push() })

// ── 시작 ────────────────────────────────────────────────
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => popup(true))
  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { if (quitting) app.quit() })
  app.setAppUserModelId('mato.game-scheduler')
  Menu.setApplicationMenu(null)
  // 이 파일을 다 읽어야 ready가 오므로 여기서 await로 기다리면 안 된다.
  void app.whenReady().then(start)
}

function start() {
  store = new Store(path.join(app.getPath('userData'), 'scheduler.json'), safeStorage)
  icons = new Icons(path.join(app.getPath('userData'), 'icons'), { get: (u) => get(u, {}), request })
  protocol.handle('app', (r) => {
    const icon = /^\/icon\/([\w-]+)$/.exec(new URL(r.url).pathname)
    if (icon) return icons.response(icon[1])
    const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(r.url).pathname)))
    if (!file.startsWith(path.join(ROOT, 'ui') + path.sep)) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).href)
  })
  createWindow()
  void loadIcons()
  setInterval(loadIcons, 60 * MINUTE)
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 32, height: 32 }))
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '할 일 보기', click: () => popup(true) },
      { label: '새로고침', click: () => void refresh(true) },
      { type: 'separator' },
      { label: '끝내기', click: () => app.quit() },
    ]))
    tray.on('click', () => popup(true))
  } catch { /* 트레이가 없는 우분투에서는 프로그램을 다시 실행하면 창이 뜬다 */ }
  win.once('ready-to-show', () => popup(!process.argv.includes(HIDDEN)))
  setInterval(tick, 20_000)
}
