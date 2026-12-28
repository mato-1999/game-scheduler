import assert from 'node:assert/strict'
import { merge, payOf, RATES, readRate, readRecord, summary, wonPerUnit } from '../src/core/gacha.mjs'
import { hoyoPulls, yostarPulls } from '../src/core/pulls.mjs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { findLists, readCustom } from '../src/core/custom.mjs'
import { loadPlayer, READ, signed } from '../src/core/hoyolab.mjs'
import { arknightsItems, blueArchiveItems, customRequest, findPeriod, hoyoItems, mapleItems, PRESETS, steamItems } from '../src/core/providers.mjs'
import { build, remaining } from '../src/core/tasks.mjs'
import { lastReset, nextReset, toTime } from '../src/core/time.mjs'
import { agenda, calendar } from '../src/ui/agenda.mjs'
import { presetOf, steamGames } from '../src/main/installed.mjs'
import { Store } from '../src/main/store.mjs'

const T = (s) => Date.parse(s)
const now = T('2026-12-28T06:00:00Z') // 월요일 15:00 KST

test('게임별 초기화 시각', () => {
  const next = (id, kind, at = now) => new Date(nextReset(PRESETS[id].reset, kind, at)).toISOString()
  assert.equal(next('limbus', 'daily'), '2026-12-28T21:00:00.000Z')
  assert.equal(next('limbus', 'weekly'), '2026-12-30T21:00:00.000Z') // 목요일 06:00 KST
  assert.equal(next('genshin', 'daily'), '2026-12-28T20:00:00.000Z') // 05:00 KST
  assert.equal(next('genshin', 'weekly', T('2026-12-27T19:59:59Z')), '2026-12-27T20:00:00.000Z')
  assert.equal(next('genshin', 'weekly', T('2026-12-27T20:00:00Z')), '2027-01-03T20:00:00.000Z')
  assert.equal(next('bluearchive', 'daily'), '2026-12-28T19:00:00.000Z') // 04:00 KST
  assert.equal(next('nte', 'weekly'), '2027-01-03T20:00:00.000Z') // 월요일 05:00 KST
})

test('시각 읽기', () => {
  assert.equal(toTime(1799006399), 1799006399000)
  assert.equal(toTime(0), null)
  assert.equal(toTime('2026-12-28T10:00:00', 540), T('2026-12-28T01:00:00Z'))
  assert.equal(toTime('2026-12-28T00:00+09:00'), T('2026-12-27T15:00:00Z'))
  assert.equal(toTime('이벤트'), null)
})

test('공지 글의 기간', () => {
  const p = findPeriod('기간 2026년 12월 3일(목) 19:00 ~ 2026년 12월 9일(수) 23:59 (KST)')
  assert.deepEqual(p, { start: T('2026-12-03T10:00:00Z'), end: T('2026-12-09T14:59:00Z') })
  assert.equal(findPeriod('2026년 12월 24일(목) 점검 후 ~ 1월 7일(목) 10:00').end, T('2027-01-07T01:00:00Z'))
  assert.equal(findPeriod('2026년 11월 30일(월) 19:00 라이브'), null)
})

test('스팀 소식: 지난 이벤트와 오래된 글은 뺀다', () => {
  const item = (title, text, date) => `<item><title>${title}</title><description><![CDATA[${text}]]></description><link>https://a/${title}</link><pubDate>${date}</pubDate></item>`
  const xml = `<rss version="2.0"><channel>${item('A &amp; B', '2026년 12월 24일(목) 10:00 ~ 2027년 1월 7일(목) 10:00', 'Thu, 24 Dec 2026 01:00:00 +0000')}${item('old', '', 'Tue, 01 Dec 2026 01:00:00 +0000')}${item('over', '2026년 12월 3일 ~ 2026년 12월 9일', 'Thu, 24 Dec 2026 01:00:00 +0000')}</channel></rss>`
  const rows = build({ preset: 'limbus', config: {}, items: steamItems(xml, now) }, now)
  assert.deepEqual(rows.map((r) => r.title), ['A & B'])
  assert.throws(() => steamItems('<html></html>', now))
})

test('블루 아카이브: 복각과 레이드 이름', () => {
  const items = blueArchiveItems({ Regions: [{ Name: 'Global', CurrentEvents: [{ event: 10848, start: 1797904800, end: 1799114400 }], CurrentRaid: [{ type: 'MultiFloorRaid', raid: 1, start: 1, end: 1799089200 }] }] }, { EventName: { 848: '여름' } })
  assert.deepEqual(items.map((i) => i.title), ['여름 (복각)', '제약해제결전'])
})

test('명일방주: 진행 중이거나 곧 시작할 이벤트만', () => {
  const e = (id, s, x) => ({ id, name: id, displayType: 'SIDESTORY', startTime: T(s) / 1000, endTime: T(x) / 1000 })
  const basicInfo = { a: e('now', '2026-12-25', '2027-01-04'), b: e('past', '2026-11-01', '2026-12-01'), c: e('far', '2027-03-01', '2027-03-09') }
  assert.deepEqual(arknightsItems({ basicInfo }, now).map((i) => i.title), ['now'])
})

test('호요버스 달력: 끝나는 때가 없는 이벤트도 읽는다', () => {
  const items = hoyoItems({ events: [{ id: 1, name: 'A', start_time: 1797000000, end_time: 0 }], challenges: [{ id: 0, name: 'B', start_time: 1797000000, end_time: null }] })
  assert.deepEqual(items.map((i) => [i.title, i.end]), [['B', null], ['A', null]])
})

test('메이플: 등록한 콘텐츠만, 퀘스트는 상태로 완료 판단', () => {
  const c = (content_name, o) => ({ content_name, type: 'contents', registration_flag: 'true', now_count: 0, max_count: 1, quest_state: null, ...o })
  const items = mapleItems({
    daily_contents: [c('몬스터파크', { now_count: 2, max_count: 2 }), c('퀘스트', { type: 'quest', now_count: 100, max_count: 100, quest_state: '1' }), c('등록 안 함', { registration_flag: 'false' })],
    weekly_contents: null, boss_contents: [{ content_name: '스우', difficulty: '하드', cycle: '주간', registration_flag: 'true', complete_flag: 'true' }],
  }, '견본')
  assert.deepEqual(items.map((i) => [i.title, i.kind, i.done]), [['몬스터파크', 'daily', true], ['퀘스트', 'daily', false], ['스우 하드', 'weekly', true]])
})

test('체크는 초기화가 지나면 풀리고, 이벤트 체크는 남는다', () => {
  const g = { preset: 'limbus', config: {}, tasks: [{ id: '1', title: '채광', kind: 'daily' }], items: [{ id: 'e', title: '이벤트', kind: 'event' }], checks: {} }
  for (const r of build(g, now)) g.checks[r.key] = now
  assert.equal(remaining(build(g, now)), 0)
  assert.equal(remaining(build(g, now + 86_400_000)), 1)
})

test('플레이어 정보가 손으로 체크하는 항목을 대신하고, 초기화 뒤에는 옛 완료를 버린다', async () => {
  const get = async (url) => (url.includes('getGameRecordCard')
    ? { retcode: 0, data: { list: [{ game_id: 2, region: 'os_usa', game_role_id: '1', nickname: 'a', level: 5 }, { game_id: 2, region: 'os_asia', game_role_id: '8', nickname: 'b', level: 60 }] } }
    : { retcode: 0, data: { finished_task_num: 4, total_task_num: 4, is_extra_task_reward_received: true, current_resin: 200, max_resin: 200, resin_recovery_time: '0', url } })
  const { player, items } = await loadPlayer('genshin', { get, user: '1', now })
  assert.equal(player, 'b · Lv.60')
  const g = { preset: 'genshin', config: {}, tasks: [{ id: '1', title: '일일 의뢰 4개', kind: 'daily', task: 'commissions' }, { id: '2', title: '내 할 일', kind: 'daily' }], live: { items, at: now }, checks: {} }
  const done = (at) => build(g, at).filter((r) => r.done).map((r) => r.title)
  assert.deepEqual(done(now), ['일일 의뢰', '일일 의뢰 추가 보상 받기'])
  assert.deepEqual(done(now + 86_400_000), [])
  assert.ok(!build(g, now).some((r) => r.title === '일일 의뢰 4개'))
  await assert.rejects(loadPlayer('genshin', { get: async () => ({ retcode: 10102 }), user: '1', now }), /실시간 메모/)
  await assert.rejects(loadPlayer('genshin', { get, user: '', now }), /로그인/)
  assert.match(signed(now).ds, /^\d{10},[A-Za-z]{6},[\da-f]{32}$/)
})

test('젠레스와 스타레일의 실시간 메모', () => {
  const z = READ.zenless({ energy: { progress: { current: 30, max: 240 }, restore: 100 }, vitality: { current: 400, max: 400 }, card_sign: 'CardSignNo', weekly_task: { cur_point: 100, max_point: 1500 } })
  assert.deepEqual(z.map((i) => i.done), [true, true, false, false])
  const s = READ.starrail({ current_train_score: 500, max_train_score: 500, current_stamina: 240, max_stamina: 300, stamina_recover_time: 60, weekly_cocoon_cnt: 0, weekly_cocoon_limit: 3 })
  assert.deepEqual(s.map((i) => i.done), [true, false, true])
})

test('직접 입력한 API: 목록과 필드를 찾아 읽는다', () => {
  const data = { meta: { tags: [{ name: 'x' }] }, data: { events: [{ id: 1, eventName: 'A', start_time: 1797000000, end_time: 1799000000 }, { id: 2, eventName: '끝남', end_time: 1700000000 }] } }
  assert.equal(findLists(data)[0].path, 'data.events')
  assert.deepEqual(readCustom(data, null, now, 540).map((i) => i.title), ['A'])
  assert.throws(() => readCustom({ a: 1 }, null, now, 540))
  assert.deepEqual(customRequest({ url: 'https://a.b/c?k={key}' }, 'x&y'), { url: 'https://a.b/c?k=x%26y', headers: {} })
  assert.throws(() => customRequest({ url: 'http://a.b' }, ''))
})

test('뽑기와 결제를 원화로 환산한다', () => {
  assert.equal(Math.round(wonPerUnit(RATES.zenless).low * 160), 2356)
  assert.equal(wonPerUnit(RATES.zenless).high, 20)
  assert.equal(wonPerUnit({ unit: 'x', per: 0, packs: [[1, 1]] }), null)
  const g = { preset: 'genshin', gacha: { pays: [{ id: 'a', at: now, won: null, amount: 3880, auto: true }, { id: 'b', at: now, won: null, amount: 12960, auto: true }, { id: 'c', at: now, won: null, amount: 777, auto: true }, { id: 'd', at: now - 60 * 86_400_000, won: 5000 }],
    pulls: [{ id: '1', at: now, top: '가' }, { id: '2', at: now }], hands: [{ id: 'e', at: now, count: 8 }] } }
  assert.deepEqual(payOf({ won: null, amount: 300 }, g), { won: 7100, name: '공월 축복' })
  const s = summary(g, now)
  assert.deepEqual([s.month.paid, s.total.paid, s.month.count, s.unknown, s.tops], [75000 + 141000, 221000, 10, 1, 1])
  assert.equal(s.total.worth, Math.round(1600 * 141000 / 8080))
  assert.equal(s.months.length, 2)
  assert.equal(summary({ preset: 'manual' }, now).total.worth, null)
  assert.deepEqual(readRate({ unit: ' 돌 ', per: '100', packs: [['10', '20', ''], ['0', '30', '월'], ['', '', '']] }), { unit: '돌', per: 100, packs: [[10, 20], [0, 30, '월']] })
  assert.throws(() => readRate({ per: -1 }))
  assert.throws(() => readRecord({ kind: 'pay', date: '2099-01-01', value: 1 }, now))
  assert.equal(readRecord({ kind: 'pull', date: '2026-12-01', value: '10' }, now).count, 10)
})

test('뽑기 기록: 끝까지 받고, 다음에는 새 것만 더하고, 지운 결제는 되살리지 않는다', async () => {
  const all = Array.from({ length: 45 }, (_, i) => ({ id: String(1000 - i), time: '2026-12-20 10:00:00', rank_type: i ? '3' : '5', name: 'n' }))
  let calls = 0
  const list = (rows, end) => ({ retcode: 0, data: { list: rows.filter((x) => end === '0' || +x.id < +end).slice(0, 20) } })
  const env = {
    user: '1', now, pause: 0, post: async (_, b) => { assert.equal(b.region, 'os_asia'); return { retcode: 0, data: { authkey: 'a%2Bb' } } },
    get: async () => ({ retcode: 0, data: { list: [{ game_id: 2, region: 'os_asia', game_role_id: 8, level: 1 }] } }),
    plain: async (u) => {
      const q = new URL(u).searchParams
      assert.equal(q.get('authkey'), 'a+b')
      calls++
      if (u.includes('GetCrystalLog')) return list([{ id: '5', datetime: '2026-12-20 10:00:00', add_num: '8080' }, { id: '4', datetime: '2026-12-20 10:00:00', add_num: '-160' }], q.get('end_id'))
      return list(q.get('gacha_type') === '301' ? all : [], q.get('end_id'))
    },
  }
  const gacha = {}
  merge(gacha, await hoyoPulls('genshin', { ...env, known: new Set() }))
  assert.deepEqual([gacha.pulls.length, gacha.pays.length, gacha.pulls[0].top, calls], [45, 1, 'n', 8])
  assert.equal(gacha.pulls[0].at, Date.UTC(2026, 11, 20, 2))
  all.unshift({ ...all[1], id: '1001' })
  calls = 0
  gacha.gone = ['5']; gacha.pays = []
  merge(gacha, await hoyoPulls('genshin', { ...env, known: new Set([...gacha.pulls.map((p) => p.id), '5']) }))
  assert.deepEqual([gacha.pulls.length, gacha.pays.length, calls], [46, 0, 6])
  await assert.rejects(hoyoPulls('genshin', { ...env, known: new Set(), post: async () => ({ retcode: -100 }) }), /다시 연결해/)
})

test('명일방주 헤드헌팅 기록: 같은 시각의 10회도 하나씩 센다', async () => {
  const rows = [...Array(10).fill({ at: 1797000100, charName: 'b', rarity: 3 }), ...Array(10).fill({ at: 1797000000, charName: 'a', rarity: 5 })]
  let paged = 0
  const get = async (u) => {
    if (u.includes('game-list')) return { code: 0, data: [{ key: 'ark', playerInfo: { uid: 1 } }] }
    if (u.includes('gacha-types')) return { code: 0, data: { types: ['한정'] } }
    paged++
    const index = +new URL(u).searchParams.get('index')
    return { code: 0, data: { count: rows.length, rows: rows.slice((index - 1) * 5, index * 5) } }
  }
  const { pulls } = await yostarPulls({ get, known: new Set(), pause: 0 })
  assert.equal(new Set(pulls.map((p) => p.id)).size, 20)
  assert.equal(pulls.filter((p) => p.top).length, 10)
  rows.unshift(...Array(5).fill({ at: 1797000200, charName: 'c', rarity: 2 }))
  paged = 0
  assert.equal((await yostarPulls({ get, known: new Set(pulls.map((p) => p.id)), pause: 0 })).pulls.length, 5)
  assert.ok(paged < 5)
  await assert.rejects(yostarPulls({ get: async () => ({ code: 401 }), known: new Set() }), /다시 연결해/)
})

test('없어진 게임은 할 일과 기록을 지닌 채 직접 추가한 게임으로 바뀐다', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'gs-')), 'a.json')
  writeFileSync(file, JSON.stringify({ games: [{ id: '1', preset: 'lostark', name: '로스트아크', config: {}, secret: 'x', items: [{ id: 'e', title: 'e', kind: 'event' }], tasks: [{ id: 't', title: '숙제', kind: 'daily' }], checks: {} }, { id: '2', preset: 'genshin', name: '원신', config: {} }] }))
  const [gone, kept] = new Store(file, null).data.games
  assert.deepEqual([gone.preset, gone.secret, gone.items.length, build(gone, now).map((r) => r.title)], ['manual', undefined, 0, ['숙제']])
  assert.equal(kept.preset, 'genshin')
})

test('여러 게임의 일정을 하나로 합친다', () => {
  const DAY = 86_400_000
  const a = { name: 'a', rows: [{ title: '일일', kind: 'daily', end: now + 1.2 * DAY }, { title: '소식', kind: 'event', end: null, posted: 1 }, { title: '먼 이벤트', kind: 'event', start: now - DAY, end: now + 30 * DAY }, { title: '끝낸 일', kind: 'daily', done: true, end: now + DAY }] }
  const b = { name: 'b', rows: [{ title: '곧 끝', kind: 'event', end: now + 3600_000 }, { title: '주간', kind: 'weekly', end: now + 3 * DAY }, { title: '예정', kind: 'event', upcoming: true, start: now + 5 * DAY, end: now + 6 * DAY }] }
  assert.deepEqual(agenda([a, b], now).map((g) => [g.id, g.rows.map((x) => x.row.title)]), [['today', ['곧 끝', '일일']], ['week', ['주간']], ['later', ['먼 이벤트']], ['open', ['소식']]])
  const c = calendar([a, b], now, 14)
  assert.deepEqual(c.bars.map((x) => [x.row.title, x.before, x.after]), [['곧 끝', true, false], ['예정', false, false], ['먼 이벤트', true, true]])
  assert.ok(c.bars.every((x) => x.left >= 0 && x.right <= 1 && x.left < x.right))
  assert.equal(c.dates.length, 14)
  assert.deepEqual(calendar([a, b], now + 60 * DAY, 14).bars, [])
})

test('설치된 게임을 이름과 스팀 라이브러리에서 찾는다', () => {
  assert.deepEqual(['원신', 'Genshin Impact', 'Honkai: Star Rail', '붕괴: 스타레일', '명일방주', 'Arknights (KR)', '명일방주: 엔드필드', 'Arknights: Endfield', 'NTE: Neverness to Everness', 'Zenless Zone Zero', 'MapleStory Worlds', 'Notepad'].map(presetOf),
    ['genshin', 'genshin', 'starrail', 'starrail', 'arknights', 'arknights', undefined, undefined, 'nte', 'zenless', undefined, undefined])
  const dir = mkdtempSync(path.join(tmpdir(), 'gs-'))
  const [root, more] = ['a', 'b'].map((d) => path.join(dir, d))
  for (const d of [root, more]) mkdirSync(path.join(d, 'steamapps'), { recursive: true })
  const q = (v) => v.replaceAll('\\', '\\\\')
  writeFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${q(root)}" } "1" { "path" "${q(more)}" } "2" { "path" "Z:\\\\gone" } }`)
  writeFileSync(path.join(root, 'steamapps', 'appmanifest_228980.acf'), '"AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" }')
  writeFileSync(path.join(more, 'steamapps', 'appmanifest_1973530.acf'), '"AppState" { "appid" "1973530" "name" "Limbus \\"Company\\"" }')
  assert.deepEqual(steamGames(root), [{ app: '1973530', name: 'Limbus "Company"' }])
})
