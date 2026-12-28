// 게임마다 다른 초기화 시각을 다룬다. 계산은 모두 밀리초(UTC) 기준이다.
const MIN = 60_000
const DAY = 86_400_000

/**
 * 초기화 규칙.
 * @typedef {{offset: number, hour: number, minute?: number, weekday: number, weekHour?: number, weekMinute?: number}} Reset
 * offset은 UTC에서 몇 분 앞서는지, weekday는 주간 초기화 요일(0=일)이다.
 */

/** 가장 최근의 초기화 시각. */
export function lastReset(reset, kind, now) {
  const weekly = kind === 'weekly'
  const h = weekly ? reset.weekHour ?? reset.hour : reset.hour
  const m = weekly ? reset.weekMinute ?? reset.minute ?? 0 : reset.minute ?? 0
  const shift = reset.offset * MIN - (h * 60 + m) * MIN
  let day = Math.floor((now + shift) / DAY)
  // 1970-01-01은 목요일(4)이다.
  if (weekly) day -= (((day + 4) % 7) - reset.weekday + 7) % 7
  return day * DAY - shift
}

export const nextReset = (reset, kind, now) => lastReset(reset, kind, now) + (kind === 'weekly' ? 7 : 1) * DAY

/** 시간대가 적히지 않은 시각(로스트아크)은 주어진 시차로 읽는다. 초 단위 숫자도 받는다. */
export function toTime(value, offset = 0) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  const number = typeof value === 'number' ? value : /^\d{10}(\d{3})?$/.test(String(value)) ? Number(value) : null
  if (number !== null) {
    // 0은 "정해지지 않음"으로 쓰인다.
    if (!Number.isFinite(number) || number <= 0) return null
    return number < 1e11 ? number * 1000 : number
  }
  const text = String(value).trim()
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(text)
  if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - offset * MIN
  if (!/^\d{4}-/.test(text)) return null
  const t = Date.parse(text)
  return Number.isNaN(t) ? null : t
}

/** 날짜만 적힌 종료일은 그날이 끝날 때까지로 본다. */
export function toEnd(value, offset = 0) {
  const t = toTime(value, offset)
  return t !== null && /^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/.test(String(value).trim()) ? t + DAY : t
}
