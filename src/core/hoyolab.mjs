// HoYoLAB의 "실시간 메모"에서 로그인한 사람의 진행 상황을 읽는다. 공개 문서가 없는 주소라 언제든 바뀔 수 있다.
import { createHash, randomInt } from 'node:crypto'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const SALT = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt'
const CARDS = 'https://bbs-api-os.hoyolab.com/game_record/card/wapi/getGameRecordCard'
const GAMES = {
  genshin: { id: 2, url: 'https://sg-public-api.hoyolab.com/event/game_record/genshin/api/dailyNote' },
  starrail: { id: 6, url: 'https://bbs-api-os.hoyolab.com/game_record/hkrpg/api/note' },
  zenless: { id: 8, url: 'https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz/note' },
}

/** 웹 화면이 보내는 것과 같은 서명 헤더. */
export function signed(now) {
  const t = Math.floor(now / 1000)
  const r = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  return {
    'x-rpc-app_version': '1.5.0', 'x-rpc-client_type': '5', 'x-rpc-language': 'ko-kr', 'x-rpc-lang': 'ko-kr',
    ds: `${t},${r},${createHash('md5').update(`salt=${SALT}&t=${t}&r=${r}`).digest('hex')}`,
  }
}

const left = (s) => {
  const m = Math.ceil(Number(s) / 60)
  return m > 0 ? `${m >= 60 ? `${Math.floor(m / 60)}시간 ` : ''}${m % 60}분 뒤 가득 참` : '가득 찼어요'
}
const item = (task, title, kind, now, max, more = {}) => ({ id: `live/${task}`, task, title, kind, tracked: true, done: now >= max, progress: [now, max], ...more })
/** 행동력은 한 번 쓸 만큼(cost) 남아 있으면 할 일로 본다. */
const energy = (task, title, now, max, cost, note) => ({ id: `live/${task}`, task, title, kind: 'daily', tracked: true, resource: true, done: now < cost, progress: [now, max], note })

/** 실시간 메모를 할 일로 옮긴다. 응답에 없는 항목은 건너뛴다. */
export const READ = {
  genshin(d) {
    const out = [
      item('commissions', '일일 의뢰', 'daily', d.finished_task_num, d.total_task_num),
      item('bonus', '일일 의뢰 추가 보상 받기', 'daily', d.is_extra_task_reward_received ? 1 : 0, 1, { progress: undefined }),
      energy('resin', '레진 사용', d.current_resin, d.max_resin, 20, left(d.resin_recovery_time)),
    ]
    const trips = d.expeditions ?? []
    if (d.max_expedition_num) {
      const back = trips.filter((x) => x.status === 'Finished').length
      out.push({ id: 'live/expedition', task: 'expedition', title: '탐사 파견', kind: 'daily', tracked: true, done: !back && trips.length >= d.max_expedition_num, note: back ? `${back}명 돌아옴` : `${trips.length} / ${d.max_expedition_num}명 파견 중` })
    }
    if (d.resin_discount_num_limit) out.push(item('boss', '주간 보스 (레진 할인)', 'weekly', d.resin_discount_num_limit - d.remain_resin_discount_num, d.resin_discount_num_limit))
    return out
  },
  starrail(d) {
    const out = [
      item('training', '일일 훈련', 'daily', d.current_train_score, d.max_train_score),
      energy('power', '개척력 사용', d.current_stamina, d.max_stamina, 40, left(d.stamina_recover_time)),
    ]
    if (d.weekly_cocoon_limit) out.push(item('boss', '전쟁의 여운', 'weekly', d.weekly_cocoon_limit - d.weekly_cocoon_cnt, d.weekly_cocoon_limit))
    if (d.max_rogue_score) out.push(item('rogue', '시뮬레이션 우주 주간 점수', 'weekly', d.current_rogue_score, d.max_rogue_score))
    return out
  },
  zenless(d) {
    const e = d.energy ?? {}
    const out = [
      item('vitality', '일일 활약도', 'daily', d.vitality?.current, d.vitality?.max),
      energy('battery', '배터리 사용', e.progress?.current, e.progress?.max, 60, left(e.restore)),
      item('scratch', '복권 긁기', 'daily', d.card_sign === 'CardSignDone' ? 1 : 0, 1, { progress: undefined }),
    ]
    const w = d.weekly_task
    if (w?.max_point) out.push(item('weeklytask', '주간 임무 점수', 'weekly', w.cur_point, w.max_point))
    const b = d.bounty_commission
    if (b?.total) out.push(item('bounty', '제로 공동 현상 의뢰', 'weekly', b.num, b.total))
    return out
  },
}

export const WORDS = {
  10001: '로그인이 풀렸어요. 계정을 다시 연결해 주세요.', 10103: 'HoYoLAB에 게임 계정이 연결돼 있지 않아요.',
  10101: 'HoYoLAB의 하루 조회 한도를 넘었어요.', 10102: 'HoYoLAB의 전적 설정에서 실시간 메모를 켜 주세요.',
}
WORDS[-100] = WORDS[10001]
for (const c of [1034, 5003, 10035, 10041]) WORDS[c] = 'HoYoLAB이 본인 확인을 요청했어요. HoYoLAB 앱이나 사이트에서 확인한 뒤 다시 시도해 주세요.'

const asker = (get, now) => async (url, params) => {
  const r = await get(`${url}?${new URLSearchParams(params)}`, signed(now))
  if (r.retcode !== 0) throw new Error(WORDS[r.retcode] ?? `HoYoLAB이 요청을 받아 주지 않았어요. (${r.retcode})`)
  return r.data
}

/** 레벨이 가장 높은 캐릭터. user: HoYoLAB 회원 번호. get: 로그인 쿠키를 실어 보내는 요청. */
export async function loadRole(game, { get, user, now }) {
  if (!user) throw new Error(WORDS[10001])
  const cards = (await asker(get, now)(CARDS, { uid: user })).list ?? []
  const roles = cards.filter((c) => c.game_id === GAMES[game].id).sort((a, b) => b.level - a.level)
  if (!roles.length) throw new Error('이 HoYoLAB 계정에서 게임 캐릭터를 찾지 못했어요.')
  return roles[0]
}

export async function loadPlayer(game, { get, user, now }) {
  const role = await loadRole(game, { get, user, now })
  const note = await asker(get, now)(GAMES[game].url, { server: role.region, role_id: role.game_role_id, ...(game === 'genshin' ? { schedule_type: '1' } : {}) })
  return { player: `${role.nickname} · Lv.${role.level}`, items: READ[game](note).filter((i) => !i.progress || i.progress.every(Number.isFinite)) }
}
