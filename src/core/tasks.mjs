// 불러온 항목, 직접 적은 할 일, 체크 기록을 합쳐 화면에 보일 목록을 만든다.
import { PRESETS } from './providers.mjs'
import { lastReset, nextReset } from './time.mjs'

const KEEP = 400 * 86_400_000
export const KINDS = ['daily', 'weekly', 'schedule', 'event']

export function resetOf(game) {
  const reset = PRESETS[game.preset].reset
  if (!PRESETS[game.preset].added) return reset
  const [hour, minute] = /^\d{2}:\d{2}$/.test(game.config.resetAt ?? '') ? game.config.resetAt.split(':').map(Number) : [0, 0]
  return { offset: -new Date().getTimezoneOffset(), hour, minute, weekday: 1 }
}

/** 체크를 기억하는 이름. 일일·주간은 초기화가 지나면 이름이 바뀌어 저절로 풀린다. */
export function checkKey(item, reset, now) {
  if (item.once || item.kind === 'event') return item.id
  return `${item.id}@${lastReset(reset, item.kind === 'weekly' ? 'weekly' : 'daily', now)}`
}

/** 초기화 전에 받아 둔 진행 상황은 이미 지난 것이므로 처음 상태로 되돌린다. */
function fresh(item, at, reset, now) {
  if (!item.tracked || item.once || item.resource || !['daily', 'weekly'].includes(item.kind) || at >= lastReset(reset, item.kind, now)) return item
  return { ...item, done: false, ...(item.progress ? { progress: [0, item.progress[1]] } : {}) }
}

export function build(game, now) {
  const reset = resetOf(game)
  const live = (game.live?.items ?? []).map((i) => fresh(i, game.live.at, reset, now))
  const known = new Set(live.map((i) => i.task))
  const items = [...live, ...(game.items ?? []).map((i) => fresh(i, game.fetchedAt ?? 0, reset, now))]
  // 플레이어 정보로 확인되는 일은 손으로 체크하는 항목을 대신한다.
  const own = (game.tasks ?? []).filter((t) => !known.has(t.task)).map((t) => ({ id: `own/${t.id}`, title: t.title, kind: t.kind, own: true, end: t.end ?? null }))
  return [...own, ...items]
    .filter((i) => i.title && !(i.end && i.end <= now))
    .map((i) => {
      const key = checkKey(i, reset, now)
      const end = i.end ?? (i.kind === 'daily' || i.kind === 'weekly' ? nextReset(reset, i.kind, now) : null)
      const upcoming = Boolean(i.start && i.start > now)
      const next = i.times ? i.times.find((t) => t > now) ?? null : undefined
      return { ...i, key, end, upcoming, next, done: i.tracked ? Boolean(i.done) : Boolean(game.checks?.[key]) }
    })
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
      || a.upcoming - b.upcoming
      || (a.kind === 'schedule' ? (a.next ?? Infinity) - (b.next ?? Infinity) || 0 : 0)
      || (a.kind === 'event' ? (a.end ?? Infinity) - (b.end ?? Infinity) || 0 : 0))
}

/** 남은 할 일. 안내 문구, 기간 없는 소식, 아직 시작하지 않은 이벤트는 세지 않는다. */
export const remaining = (rows) => rows.filter((r) => !r.done && !r.info && !r.upcoming && r.next !== null && !(r.posted && !r.end)).length

export function prune(checks, now) {
  return Object.fromEntries(Object.entries(checks ?? {}).filter(([, t]) => now - t < KEEP))
}
