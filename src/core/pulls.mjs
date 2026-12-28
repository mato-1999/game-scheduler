// 로그인한 계정의 뽑기 기록과 결제 기록을 읽는다. 공개 문서가 없는 주소라 언제든 바뀔 수 있다.
import { loadRole, WORDS } from './hoyolab.mjs'
import { toTime } from './time.mjs'

const SIZE = 20
const MAX_PAGES = 500
const AUTHKEY = 'https://api-account-os.hoyoverse.com/binding/api/genAuthKeyByCookieToken'
const GAMES = {
  genshin: { biz: 'hk4e_global', url: 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/', types: [100, 200, 301, 302, 500], top: '5' },
  starrail: { biz: 'hkrpg_global', url: 'https://public-operation-hkrpg-sg.hoyoverse.com/common/gacha_record/api/', types: [1, 2, 11, 12, 21, 22], top: '5' },
  zenless: { biz: 'nap_global', url: 'https://public-operation-nap-sg.hoyoverse.com/common/gacha_record/api/', types: [1, 2, 3, 5, 102, 103], top: '4' },
}
const CRYSTAL = 'https://hk4e-api-os.hoyoverse.com/common/hk4e_self_help_query/User/GetCrystalLog'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** 기록에 적힌 시각은 서버 시각이다. 미국 UTC-5, 유럽 UTC+1, 나머지 UTC+8. */
const offsetOf = (region) => (/us/.test(region) ? -300 : /eu/.test(region) ? 60 : 480)

/** 새 기록부터 받다가 이미 아는 기록이 나오면 멈춘다. */
async function pages(ask, known) {
  const out = []
  let end = '0'
  for (let n = 0; n < MAX_PAGES; n++) {
    const list = (await ask(end)) ?? []
    const fresh = list.filter((x) => !known.has(String(x.id)))
    out.push(...fresh)
    if (list.length < SIZE || fresh.length < list.length) break
    end = String(list.at(-1).id)
  }
  return out
}

/**
 * post: 로그인 쿠키(cookie)를 실어 조회용 임시 키를 받는 요청. 임시 키는 저장하지 않는다.
 * known: 이미 가진 뽑기와 결제의 id.
 */
export async function hoyoPulls(game, { get, post, plain, user, now, known, pause = 300 }) {
  const { biz, url, types, top } = GAMES[game]
  const role = await loadRole(game, { get, user, now })
  const authkey = async (auth_appid) => {
    const r = await post(AUTHKEY, { auth_appid, game_biz: biz, game_uid: String(role.game_role_id), region: role.region })
    if (r.retcode !== 0) throw new Error(WORDS[r.retcode] ?? `뽑기 기록을 볼 권한을 받지 못했어요. 계정을 다시 연결해 주세요. (${r.retcode})`)
    return decodeURIComponent(r.data.authkey)
  }
  const ask = async (at, params) => {
    for (let n = 0; ; n++) {
      await wait(pause)
      const r = await plain(`${at}?${new URLSearchParams({ authkey_ver: '1', lang: 'ko', game_biz: biz, size: String(SIZE), ...params })}`)
      if (r.retcode === 0) return r.data?.list
      // 너무 잦다는 응답이면 조금 쉬었다가 다시 묻는다.
      if (r.retcode !== -110 || n >= 3) throw new Error(`기록을 받지 못했어요. (${r.retcode})`)
      await wait(pause * 10)
    }
  }
  const time = (text) => toTime(text, offsetOf(role.region))
  const key = await authkey('webview_gacha')
  const pulls = []
  for (const type of types) {
    const path = game === 'starrail' && type > 20 ? 'getLdGachaLog' : 'getGachaLog'
    const list = await pages((end_id) => ask(url + path, { authkey: key, gacha_type: String(type), real_gacha_type: String(type), end_id }), known)
    pulls.push(...list.map((x) => ({ id: String(x.id), at: time(x.time), ...(String(x.rank_type) === top ? { top: x.name } : {}) })))
  }
  let pays = []
  if (game === 'genshin') {
    const csc = await authkey('csc')
    const list = await pages((end_id) => ask(CRYSTAL, { authkey: csc, sign_type: '2', end_id }), known)
    // 창세의 결정이 들어온 것만 결제다. 쓴 것은 음수로 온다.
    pays = list.filter((x) => Number(x.add_num) > 0).map((x) => ({ id: String(x.id), at: time(x.datetime), won: null, amount: Number(x.add_num), memo: '', auto: true }))
  }
  return { pulls: pulls.filter((p) => p.at), pays: pays.filter((p) => p.at) }
}

const YOSTAR = 'https://account.yostar.kr/api'
const yostar = async (get, path) => {
  const r = await get(`${YOSTAR}/${path}`, { lang: 'kr' })
  if (r.code !== 0) throw new Error(`Yostar 로그인이 풀렸거나 기록을 받지 못했어요. 계정을 다시 연결해 주세요. (${r.code})`)
  return r.data
}
export async function yostarPlayer(get) {
  const info = (await yostar(get, 'user/game-list')).find((g) => g.key === 'ark')?.playerInfo
  if (!info) throw new Error('이 Yostar 계정에서 명일방주 정보를 찾지 못했어요.')
  return info
}

/** 명일방주 한국 서버: Yostar 계정 센터가 최근 90일의 헤드헌팅 기록을 보여 준다. */
export async function yostarPulls({ get, known, pause = 200 }) {
  await yostarPlayer(get)
  const { types } = await yostar(get, 'game/gacha-types?key=ark')
  const pulls = []
  for (const type of types) {
    const rows = []
    const seen = new Map()
    for (let index = 1; index <= MAX_PAGES; index++) {
      const data = await yostar(get, `game/gachas?key=ark&index=${index}&size=100&type=${encodeURIComponent(type)}`)
      const list = data.rows ?? []
      rows.push(...list)
      if (!list.length || rows.length >= data.count) break
      // 이미 가진 시각까지 왔고 그 시각의 묶음이 끝났으면 멈춘다.
      if (rows.some((r) => r.at !== list.at(-1).at && known.has(`${type}/${r.at}/0`))) break
      await wait(pause)
    }
    // 번호가 없는 기록이라 같은 시각에 몇 번째인지로 구별한다. 등급은 0부터 센다(5가 6성).
    for (const r of rows) {
      const n = seen.get(r.at) ?? 0
      seen.set(r.at, n + 1)
      pulls.push({ id: `${type}/${r.at}/${n}`, at: toTime(r.at), ...(r.rarity === 5 ? { top: r.charName } : {}) })
    }
  }
  return { pulls: pulls.filter((p) => p.at && !known.has(p.id)), pays: [] }
}
