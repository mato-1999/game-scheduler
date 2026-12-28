// 게임별 API 연결. 각 load는 할 일 목록을 돌려준다.
//
// 항목: { id, title, kind, group?, note?, start?, end?, link?, progress?: [현재, 목표], tracked?, done?, once? }
//  - kind: daily | weekly | event | schedule(오늘 열리는 콘텐츠)
//  - tracked: 게임이 완료 여부를 알려 준다. 없으면 사람이 직접 체크한다.
//  - once: 초기화 때마다 id가 바뀌어, 체크를 id로만 기억하면 되는 항목.
import { readCustom } from './custom.mjs'
import { lastReset, nextReset, toTime } from './time.mjs'

const KST = 540
const enc = encodeURIComponent
const list = (v) => (Array.isArray(v) ? v : [])

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

const flag = (v) => v === true || v === 'true'

export function mapleItems(state, group) {
  const all = [...list(state.daily_contents), ...list(state.weekly_contents), ...list(state.boss_contents)]
  // 게임 안 스케줄러에 등록해 둔 것만 보여 준다. 하나도 없으면 보스를 뺀 전부를 보여 준다.
  const any = all.some((c) => flag(c.registration_flag))
  const pick = (v) => list(v).filter((c) => !any || flag(c.registration_flag))
  const content = (kind) => (c) => ({
    id: `${group}/${kind}/${c.type}/${c.content_name}`, title: c.content_name, kind, group, tracked: true,
    done: c.type === 'quest' ? String(c.quest_state) === '2' : c.max_count > 0 && c.now_count >= c.max_count,
    ...(c.max_count > 1 ? { progress: [c.now_count, c.max_count] } : {}),
  })
  return [
    ...pick(state.daily_contents).map(content('daily')),
    ...pick(state.weekly_contents).map(content('weekly')),
    ...(any ? pick(state.boss_contents) : []).map((b) => {
      const cycle = String(b.cycle)
      const daily = /day|dai|일/i.test(cycle)
      return {
        id: `${group}/boss/${b.content_name}/${b.difficulty}`, title: [b.content_name, b.difficulty].filter(Boolean).join(' '),
        kind: daily ? 'daily' : 'weekly', group, tracked: true, done: flag(b.complete_flag), note: /month|월/i.test(cycle) ? '월간 보스' : '보스',
      }
    }),
  ]
}

async function maple({ get, key, config }) {
  const url = (p) => `https://open.api.nexon.com/maplestory/v1/${p}`
  const headers = { 'x-nxopen-api-key': key }
  const items = list((await get(url('notice-event'), headers)).event_notice).map((e) => ({
    id: `event/${e.notice_id}`, title: e.title, kind: 'event', link: e.url,
    start: toTime(e.date_event_start, KST), end: toTime(e.date_event_end, KST),
  }))
  const owned = list((await get(url('character/list'), headers)).account_list).flatMap((a) => list(a.character_list))
  const wanted = String(config.characters ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const chosen = wanted.length
    ? wanted.map((n) => owned.find((c) => c.character_name === n) ?? { character_name: n })
    : owned.toSorted((a, b) => b.character_level - a.character_level).slice(0, 1)
  for (const c of chosen) {
    const name = c.character_name
    if (!c.ocid) {
      items.push({ id: `${name}/missing`, title: `${name}: 이 API 키의 계정에 없는 캐릭터예요`, kind: 'daily', group: name, info: true })
      continue
    }
    try {
      items.push(...mapleItems(await get(url(`scheduler/character-state?ocid=${enc(c.ocid)}`), headers), name))
    } catch (e) {
      // 오늘 접속하지 않은 캐릭터는 기록이 없을 수 있다.
      if (e.status !== 400) throw e
      items.push({ id: `${name}/none`, title: `${name}: 스케줄러 기록이 없어요. 게임에 접속하면 나타나요`, kind: 'daily', group: name, info: true })
    }
  }
  return items
}

export function lostArkSchedule(calendar, reset, now) {
  const from = lastReset(reset, 'daily', now)
  const to = nextReset(reset, 'daily', now)
  const rows = new Map()
  for (const c of list(calendar)) {
    const times = list(c.StartTimes).map((t) => toTime(t, KST)).filter((t) => t >= from && t < to)
    if (!times.length) continue
    const island = /모험\s*섬/.test(c.CategoryName)
    const title = island ? c.ContentsName : c.CategoryName
    const row = rows.get(title) ?? { title, island, times: new Set(), gold: false }
    for (const t of times) row.times.add(t)
    if (island) {
      const rewards = list(c.RewardItems).flatMap((r) => (Array.isArray(r.Items) ? r.Items : [r]))
      row.gold ||= rewards.some((r) => r.Name === '골드' && (!r.StartTimes || r.StartTimes.some((t) => { const x = toTime(t, KST); return x >= from && x < to })))
    }
    rows.set(title, row)
  }
  return [...rows.values()].map((r) => {
    const times = [...r.times].sort((a, b) => a - b)
    return {
      id: `schedule/${r.title}`, title: r.title, kind: 'schedule', times,
      ...(r.island ? { note: r.gold ? '모험 섬 · 골드' : '모험 섬' } : {}),
    }
  })
}

async function lostArk({ get, key, now, reset }) {
  const url = (p) => `https://developer-lostark.game.onstove.com/${p}`
  const headers = { authorization: `bearer ${key.replace(/^bearer\s+/i, '')}`, accept: 'application/json' }
  const events = list(await get(url('news/events'), headers)).map((e) => ({
    id: `event/${e.Link ?? e.Title}`, title: e.Title, kind: 'event', link: e.Link, start: toTime(e.StartDate, KST), end: toTime(e.EndDate, KST),
  }))
  return [...lostArkSchedule(await get(url('gamecontents/calendar'), headers), reset, now), ...events]
}

export function vaultItems(vault, kind, end) {
  return list(vault.objectives).map((o) => {
    const full = o.progress_current >= o.progress_complete
    return {
      id: `${kind}/${o.id}`, title: o.title, kind, tracked: true, done: Boolean(o.claimed), end,
      progress: [Math.min(o.progress_current, o.progress_complete), o.progress_complete],
      note: full && !o.claimed ? '보상을 받을 수 있어요' : o.track,
    }
  })
}

async function guildWars2({ get, key, now, reset }) {
  const url = (p) => `https://api.guildwars2.com/v2/${p}`
  const headers = { authorization: `Bearer ${key}` }
  const account = await get(url('account'), headers)
  const seen = toTime(account.last_modified) ?? now
  const items = []
  // 초기화 뒤 접속하기 전에는 지난 목표가 그대로 내려온다. 지난 완료를 오늘 것으로 보이지 않게 한다.
  for (const [kind, label] of [['daily', '오늘'], ['weekly', '이번 주']]) {
    if (seen < lastReset(reset, kind, now)) items.push({ id: `${kind}/login`, title: `게임에 접속하면 ${label} 목표가 나타나요`, kind, info: true })
    else items.push(...vaultItems(await get(url(`account/wizardsvault/${kind}`), headers), kind, null))
  }
  const season = await get(url('wizardsvault'), {})
  items.push(...vaultItems(await get(url('account/wizardsvault/special'), headers), 'event', toTime(season.end)))
  return items
}

const mode = (m) => m?.missionType ?? m?.type
export function warframeItems(s) {
  const time = (v) => toTime(v)
  const items = []
  if (s.sortie?.id) {
    items.push({
      id: `sortie/${s.sortie.id}`, title: `출격: ${s.sortie.boss}`, kind: 'daily', once: true, end: time(s.sortie.expiry),
      note: list(s.sortie.variants).map(mode).filter(Boolean).join(' → '),
    })
  }
  if (s.archonHunt?.id) {
    items.push({
      id: `archon/${s.archonHunt.id}`, title: `집정관 사냥: ${s.archonHunt.boss}`, kind: 'weekly', once: true, end: time(s.archonHunt.expiry),
      note: list(s.archonHunt.missions).map(mode).filter(Boolean).join(' → '),
    })
  }
  for (const c of list(s.nightwave?.activeChallenges)) {
    items.push({
      id: `nightwave/${c.id}`, title: c.desc ? `${c.title}: ${c.desc}` : c.title, kind: c.isDaily ? 'daily' : 'weekly', once: true,
      end: time(c.expiry), note: `나이트웨이브 +${Number(c.reputation).toLocaleString('ko-KR')}`,
    })
  }
  const trader = s.voidTrader
  if (trader?.activation) {
    items.push({
      id: `trader/${trader.activation}`, title: trader.character ?? '보이드 상인', kind: 'event', note: trader.location,
      start: time(trader.activation), end: time(trader.expiry),
    })
  }
  for (const e of list(s.events)) {
    items.push({ id: `event/${e.id}`, title: e.description || e.tooltip || '이벤트', kind: 'event', note: e.node, start: time(e.activation), end: time(e.expiry) })
  }
  return items
}

export function hoyoItems(calendar) {
  const row = (type) => (e) => ({
    id: `${type}/${e.id || e.name}/${e.start_time ?? ''}`, title: e.name, kind: 'event',
    start: toTime(e.start_time), end: toTime(e.end_time), ...(type === 'challenge' ? { note: '정기 도전' } : {}),
  })
  return [...list(calendar.challenges).map(row('challenge')), ...list(calendar.events).map(row('event'))].filter((e) => e.title)
}
const hoyo = (game) => async ({ get }) => hoyoItems(await get(`https://api.ennead.cc/mihoyo/${game}/calendar?lang=ko`, {}))

/** API 키를 넣을 자리({key})가 있으면 주소에, 없으면 헤더에 넣는다. */
export function customRequest(config, key) {
  let url
  try { url = new URL(String(config.url ?? '').trim().replaceAll('{key}', () => enc(key ?? ''))) } catch { throw new Error('API 주소를 확인해 주세요.') }
  if (url.protocol !== 'https:') throw new Error('https:// 로 시작하는 주소만 쓸 수 있어요.')
  const header = String(config.header ?? '').trim()
  if (header && !/^[\w-]+$/.test(header)) throw new Error('헤더 이름에는 영문, 숫자, - 만 쓸 수 있어요.')
  return { url: url.href, headers: key && header ? { [header]: key } : {} }
}

async function custom({ get, key, config, now, reset }) {
  const r = customRequest(config, key)
  const kind = ['daily', 'weekly', 'event'].includes(config.kind) ? config.kind : 'event'
  return readCustom(await get(r.url, r.headers), config.map, now, reset.offset).map((i) => ({ ...i, kind }))
}

const PERIOD = /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일[^~\d]*(?:(\d{1,2}):(\d{2}))?[^~\d]*~\s*(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일[^~\d]*(?:(\d{1,2}):(\d{2}))?/
/** 공지 글에 적힌 "2026년 12월 3일(목) 19:00 ~ 12월 9일(수) 23:59" 같은 기간(한국 시간). */
export function findPeriod(text) {
  const m = PERIOD.exec(text)
  if (!m) return null
  const kst = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi) - KST * 60_000
  const start = kst(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0))
  let end = m[9] ? kst(+(m[6] ?? m[1]), +m[7], +m[8], +m[9], +m[10]) : kst(+(m[6] ?? m[1]), +m[7], +m[8] + 1, 0, 0)
  // 해를 넘기는 기간에서 뒤쪽 연도를 생략한 경우.
  if (end <= start && !m[6]) end = m[9] ? kst(+m[1] + 1, +m[7], +m[8], +m[9], +m[10]) : kst(+m[1] + 1, +m[7], +m[8] + 1, 0, 0)
  return end > start ? { start, end } : null
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (t) => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, x, n) => {
  if (n) return ENTITY[n] ?? all
  const code = d ? Number(d) : parseInt(x, 16)
  return code <= 0x10ffff ? String.fromCodePoint(code) : all
})
const NEWS_DAYS = 14 * 86_400_000

/** 스팀 공식 소식(RSS). 기간이 적힌 글은 그 기간 동안, 나머지는 올라온 뒤 2주 동안 보여 준다. */
export function steamItems(xml, now) {
  if (!/<rss[\s>]/.test(xml)) throw new Error('스팀 소식을 읽지 못했어요.')
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, body]) => {
    const tag = (n) => {
      const raw = new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`).exec(body)?.[1].trim() ?? ''
      const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw)
      return cdata ? cdata[1] : decode(raw)
    }
    const title = decode(tag('title')).trim()
    const link = tag('link')
    const posted = Date.parse(tag('pubDate'))
    if (!title || Number.isNaN(posted)) return []
    const period = findPeriod(decode(tag('description').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' '))
    if (!period && now - posted > NEWS_DAYS) return []
    return [{ id: `news/${link || title}`, title, kind: 'event', link, note: '공식 소식', posted, ...(period ?? {}) }]
  })
}
const steam = (app) => ({ getText, now }) => getText(`https://store.steampowered.com/feeds/news/app/${app}/?l=koreana`, {}).then((x) => steamItems(x, now))

/** 스팀 상점에서 이름으로 찾는다. */
export async function searchSteam(term, get) {
  const r = await get(`https://store.steampowered.com/api/storesearch/?term=${enc(term)}&l=koreana&cc=KR`, {})
  return list(r.items).filter((i) => i.type === 'app' && Number.isInteger(i.id) && i.name).slice(0, 8).map((i) => ({ app: String(i.id), name: i.name }))
}

const RAIDS = { Raid: '총력전', EliminateRaid: '대결전', TimeAttack: '종합전술시험', MultiFloorRaid: '제약해제결전', WorldRaid: '연합 작전' }
export function blueArchiveItems(config, names) {
  const region = list(config.Regions).find((r) => r.Name === 'Global')
  if (!region) throw new Error('블루 아카이브 일정을 읽지 못했어요.')
  const time = (x) => ({ start: toTime(x.start), end: toTime(x.end) })
  return [
    ...list(region.CurrentEvents).map((e) => {
      // 10000을 더한 번호는 같은 이벤트의 복각이다.
      const again = e.event > 10000
      const name = names.EventName?.[e.event] ?? names.EventName?.[e.event % 10000]
      return { id: `event/${e.event}/${e.start}`, title: `${name ?? '진행 중인 이벤트'}${again ? ' (복각)' : ''}`, kind: 'event', note: '이벤트', ...time(e) }
    }),
    ...list(region.CurrentRaid).map((r) => ({
      id: `raid/${r.type}/${r.start}`, title: names.StageType?.[r.type] ?? RAIDS[r.type] ?? '레이드', kind: 'event', note: '기간 한정 전투', ...time(r),
    })),
  ]
}
async function blueArchive({ get }) {
  const [config, names] = await Promise.all(['config', 'kr/localization'].map((f) => get(`https://schaledb.com/data/${f}.min.json`, {})))
  return blueArchiveItems(config, names)
}

const STAGES = { SIDESTORY: '사이드 스토리', MINISTORY: '스토리 컬렉션', BRANCHLINE: '브랜치 라인' }
export function arknightsItems(table, now) {
  return Object.values(table.basicInfo ?? {})
    .filter((a) => a.name && a.endTime * 1000 > now && a.startTime * 1000 < now + NEWS_DAYS)
    .map((a) => ({
      id: `event/${a.id}`, title: a.name, kind: 'event', note: STAGES[a.displayType] ?? '한정 이벤트', start: toTime(a.startTime), end: toTime(a.endTime),
    }))
}
const arknights = async ({ get, now }) => arknightsItems(
  await get('https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/master/kr/gamedata/excel/activity_table.json', {}), now)

const ANANTA_RELEASE = Date.UTC(2027, 0, 14, 15)
async function ananta(ctx) {
  const items = ctx.now < ANANTA_RELEASE + 7 * 86_400_000
    ? [{ id: 'release', title: '글로벌 정식 출시', kind: 'event', note: '2027년 1월 15일 · 시각은 미정', start: ANANTA_RELEASE, end: ANANTA_RELEASE + 7 * 86_400_000 }] : []
  return [...items, ...await steam(4814120)(ctx)]
}

const HOYO_RESET = { offset: 480, hour: 4, weekday: 1 }
const HOYO_ABOUT = '팬이 운영하는 공개 API에서 이벤트 기간을 가져와요. 초기화는 아시아 서버 기준이에요.'
const HOUR = 3_600_000
/** 초기화 시각을 사람이 정하는 게임. 실제 값은 tasks.mjs의 resetOf가 채운다. */
const OWN_RESET = { offset: 0, hour: 0, weekday: 1 }
const COMMON = [['daily', '출석 보상', 1], ['daily', '일일 임무', 1], ['daily', '행동력 사용', 1], ['weekly', '주간 임무', 1]]

// 할 일은 [주기, 이름, 처음부터 켜 둘지, 플레이어 정보에서 같은 일을 가리키는 이름]으로 적는다.
// player가 있는 게임은 계정을 연결하면 진행 상황을 읽어 저절로 체크한다. alias는 검색에 쓴다.
// account는 뽑기 기록을 받을 계정, store와 steam은 아이콘을 받을 앱스토어와 스팀의 번호다.
export const PRESETS = {
  limbus: {
    store: '6444112366', alias: '림버스 림컴 limbus company 프로젝트문', name: '림버스 컴퍼니', mark: 'LCB', featured: true, steam: '1973530', load: steam(1973530), every: HOUR,
    reset: { offset: KST, hour: 6, weekday: 4 }, gives: '스팀 공식 소식과 이벤트 기간',
    about: '공식 이벤트 API가 없어서 스팀 공식 소식을 가져와요. 기간이 그림으로만 적힌 공지는 기간 없이 나와요.',
    terms: { head: '관리자 업무 일지', daily: '오늘의 업무', weekly: '이번 주 업무', event: '공지와 이벤트' },
    tasks: [['daily', '엔케팔린 모듈 제작', 1], ['daily', '경험치 채광', 1], ['daily', '끈 채광 3회', 1], ['weekly', '거울 던전 주간 보너스 3회', 1], ['weekly', '주간 임무 보상', 1]],
  },
  zenless: {
    store: '1606356401', account: 'hoyolab', alias: '젠존제 zzz zenless zone zero', player: true, name: '젠레스 존 제로', mark: 'ZZZ', featured: true, load: hoyo('zenless'), every: HOUR, reset: HOYO_RESET, gives: '이벤트와 정기 도전 기간', about: HOYO_ABOUT,
    terms: { head: '로프꾼 의뢰판', daily: '데일리 의뢰', weekly: '위클리 의뢰', event: '한정 이벤트' },
    tasks: [['daily', '일일 활약도 채우기', 1, 'vitality'], ['daily', '배터리 사용', 1, 'battery'], ['daily', '커피 한 잔', 1], ['daily', '복권 긁기', 1, 'scratch'], ['weekly', '주간 보스', 1]],
  },
  bluearchive: {
    store: '1571873795', alias: '블아 blue archive 블루아카', name: '블루 아카이브', mark: 'BA', featured: true, load: blueArchive, every: HOUR, reset: { offset: KST, hour: 4, weekday: 1 }, gives: '이벤트, 총력전 등 기간 한정 전투',
    about: '팬이 만든 SchaleDB에서 글로벌(한국 포함) 서버 일정을 가져와요.',
    terms: { head: '선생님의 오늘 업무', daily: '일일 업무', weekly: '주간 업무', event: '샬레 일정' },
    tasks: [['daily', '카페 수입과 쓰다듬기', 1], ['daily', '스케줄', 1], ['daily', '서클 AP 받기', 1], ['daily', '현상수배', 1], ['daily', '학원교류회', 1], ['daily', '전술대항전', 1], ['daily', 'AP 소모', 1], ['daily', '상점 확인', 0], ['daily', '제조', 0], ['weekly', '주간 임무', 1]],
  },
  genshin: {
    store: '1517783697', account: 'hoyolab', alias: 'genshin impact 겐신', player: true, name: '원신', mark: '원신', featured: true, load: hoyo('genshin'), every: HOUR, reset: HOYO_RESET, gives: '이벤트, 나선 비경·환상극 기간', about: HOYO_ABOUT,
    terms: { head: '여행자의 모험 일지', daily: '오늘의 의뢰', weekly: '이번 주 의뢰', event: '진행 중인 이벤트' },
    tasks: [['daily', '일일 의뢰 4개', 1, 'commissions'], ['daily', '레진 사용', 1, 'resin'], ['daily', '탐사 파견', 0, 'expedition'], ['weekly', '주간 보스 3회', 1, 'boss'], ['weekly', '평판 의뢰', 0]],
  },
  ananta: {
    store: '6776533126', alias: '아난타 ananta mugen', name: '무한대', mark: '∞', featured: true, steam: '4814120', load: ananta, every: HOUR, reset: { offset: KST, hour: 5, weekday: 1 }, gives: '출시까지 남은 날, 스팀 공식 소식',
    about: '아직 출시 전이에요(2027년 1월 15일 예정). 일일 할 일은 출시된 뒤 직접 적거나 업데이트로 추가돼요.',
    terms: { head: '도시 생활 플래너', daily: '오늘 할 일', weekly: '이번 주 할 일', event: '소식' }, tasks: [],
  },
  azurpromilia: {
    store: '6754899430', alias: '아프로 아주르프로밀리아 azur promilia', name: '아주르 프로밀리아', mark: 'AP', featured: true, load: null, reset: { offset: KST, hour: 5, weekday: 1 }, gives: '일일·주간 숙제 목록',
    about: '이벤트를 알려 주는 공개 API가 아직 없어요. 숙제 목록은 바로 쓸 수 있고, 이벤트는 공식 페이지를 보고 종료일과 함께 적어 두면 돼요.',
    page: 'https://azurpromilia.nexon.com/news/event',
    terms: { head: '성림자의 하루', daily: '일일 숙제', weekly: '주간 숙제', event: '이벤트' },
    tasks: [['daily', '일일 활약도 100', 1], ['daily', '원초의 정수 240개 사용', 1], ['daily', '프로밀리아 패스 일일 퀘스트', 1], ['daily', '하우징 본부 자원 수령', 1], ['daily', '리리카의 가게 씨앗 구매', 1], ['daily', '교역소 주문 게시판', 0], ['daily', '필드 보스 5회', 0],
      ['weekly', '주간 활약도 100', 1], ['weekly', '프로밀리아 패스 주간 퀘스트', 1], ['weekly', '위기 토벌 키스톤 소모', 1], ['weekly', '재앙의 잔영 3회', 1], ['weekly', '희귀 키보 포획', 0]],
  },
  arknights: {
    store: '1473903308', account: 'yostar', alias: '명방 arknights', name: '명일방주', mark: 'AK', featured: true, load: arknights, every: 12 * HOUR, reset: { offset: KST, hour: 4, weekday: 1 }, gives: '한국 서버 이벤트 기간',
    about: '팬이 올리는 한국 서버 게임 데이터에서 이벤트 기간을 가져와요. 파일이 커서 12시간마다 확인해요.',
    terms: { head: '로도스 아일랜드 작전 일정', daily: '일일 임무', weekly: '주간 임무', event: '작전 기록' },
    tasks: [['daily', '일일 임무 보상', 1], ['daily', '이성 소모', 1], ['daily', '기반시설 수거', 1], ['daily', '공개모집', 1], ['daily', '크레딧 상점', 0], ['weekly', '섬멸 작전', 1], ['weekly', '주간 임무 보상', 1]],
  },
  starrail: {
    store: '1599719154', account: 'hoyolab', alias: '스타레일 붕스 honkai star rail hsr', player: true, name: '붕괴: 스타레일', mark: 'HSR', load: hoyo('starrail'), every: HOUR, reset: HOYO_RESET, gives: '이벤트와 정기 도전 기간', about: HOYO_ABOUT,
    tasks: [['daily', '일일 훈련', 1, 'training'], ['daily', '개척력 사용', 1, 'power'], ['weekly', '전쟁의 여운', 1, 'boss']],
  },
  maplestory: {
    alias: '메이플 maplestory', auto: true, every: 3 * 60_000, name: '메이플스토리', mark: 'MS', load: maple, reset: { offset: KST, hour: 0, weekday: 4 }, needsKey: true, keyLabel: 'NEXON Open API 키',
    keyUrl: 'https://openapi.nexon.com/', gives: '이벤트, 일일·주간 콘텐츠와 보스의 완료 여부',
    about: '게임 안 스케줄러에 등록한 콘텐츠를 가져와요. 완료하면 자동으로 체크돼요.', credit: 'Data based on NEXON Open API',
    fields: [{ id: 'characters', label: '캐릭터 이름', hint: '여러 명은 쉼표로 구분해요. 비우면 레벨이 가장 높은 캐릭터를 써요.' }], tasks: [],
  },
  lostark: {
    alias: '로아 lost ark', name: '로스트아크', steam: '1599340', mark: 'LA', load: lostArk, reset: { offset: KST, hour: 6, weekday: 3 }, needsKey: true, keyLabel: '로스트아크 API 키 (JWT)',
    keyUrl: 'https://developer-lostark.game.onstove.com/', gives: '이벤트, 오늘 열리는 모험 섬·필드보스 시간',
    about: '이 API는 숙제 완료 여부를 알려 주지 않아서 숙제는 직접 체크해요.',
    tasks: [['daily', '카오스 던전', 1], ['daily', '가디언 토벌', 1], ['daily', '에포나 의뢰', 1], ['weekly', '주간 레이드', 1]],
  },
  guildwars2: {
    alias: '길드워 guild wars 2 gw2', auto: true, every: 3 * 60_000, name: '길드워2', steam: '1284210', mark: 'GW2', load: guildWars2, reset: { offset: 0, hour: 0, weekday: 1, weekHour: 7, weekMinute: 30 }, needsKey: true, keyLabel: 'ArenaNet API 키',
    keyUrl: 'https://account.arena.net/applications', gives: '마법사의 금고 목표와 진행도',
    about: '키를 만들 때 account와 progression 권한을 켜 주세요. 이 API에는 한국어가 없어 목표가 영어로 나와요.', tasks: [],
  },
  warframe: {
    alias: 'warframe', name: '워프레임', mark: 'WF', steam: '230410', load: async ({ get }) => warframeItems(await get('https://api.warframestat.us/pc/?language=ko', {})),
    reset: { offset: 0, hour: 0, weekday: 1 }, gives: '출격, 집정관 사냥, 나이트웨이브, 이벤트', about: '팬이 운영하는 공개 API를 써요. 완료 여부는 직접 체크해요.', tasks: [],
  },
  steam: {
    name: '스팀 게임', mark: 'ST', added: true, load: (ctx) => steam(ctx.config.app)(ctx), every: HOUR, reset: OWN_RESET, gives: '스팀 공식 소식',
    about: '스팀 공식 소식과 이벤트 기간을 가져와요. 매일 하는 일은 직접 체크해요.', tasks: COMMON,
  },
  manual: {
    name: '직접 추가', mark: '＋', added: true, load: null, reset: OWN_RESET, gives: '직접 적은 할 일',
    about: '연결할 수 있는 정보가 없는 게임이에요. 할 일을 적어 두면 초기화 시각에 맞춰 체크가 풀려요.', tasks: COMMON,
  },
  custom: {
    added: true, name: 'API 직접 입력', mark: 'API', load: custom, reset: OWN_RESET, gives: 'JSON으로 응답하는 API의 목록',
    about: '주소를 넣으면 응답에서 제목과 기간이 들어 있는 목록을 찾아요.', tasks: [],
  },
}
