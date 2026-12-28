// 여러 게임의 할 일과 이벤트를 하나의 일정으로 합친다.
const DAY = 86_400_000

const midnight = (t) => new Date(t).setHours(0, 0, 0, 0)
/** 서머타임이 있는 곳에서도 하루씩 정확히 옮긴다. */
export const addDays = (t, n) => { const d = new Date(t); return d.setDate(d.getDate() + n) }

/** 남은 할 일을 끝나는 순서로 묶는다. 일일 할 일은 게임마다 초기화가 달라도 모두 오늘 할 일이다. */
export function agenda(games, now) {
  const groups = [
    { id: 'today', name: '오늘 안에', rows: [] }, { id: 'week', name: '7일 안에', rows: [] },
    { id: 'later', name: '그 뒤', rows: [] }, { id: 'open', name: '기간 없음', rows: [] },
  ]
  for (const game of games) {
    for (const row of game.rows) {
      if (row.done || row.upcoming) continue
      const at = row.kind === 'daily' || (row.end && row.end - now < DAY) ? 0 : !row.end ? 3 : row.end - now < 7 * DAY ? 1 : 2
      groups[at].rows.push({ game, row })
    }
  }
  for (const g of groups) g.rows.sort((a, b) => (a.row.end ?? Infinity) - (b.row.end ?? Infinity) || (b.row.posted ?? 0) - (a.row.posted ?? 0) || 0)
  return groups.filter((g) => g.rows.length)
}

/** 달력 한 장. 기간이 적힌 이벤트만 막대로 놓고, 막대의 자리는 전체 폭에 대한 비율(0~1)로 돌려준다. */
export function calendar(games, from, days) {
  const start = midnight(from)
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i))
  const end = addDays(start, days)
  const at = (t) => Math.min(1, Math.max(0, (t - start) / (end - start)))
  const bars = games.flatMap((game) => game.rows
    .filter((r) => r.kind === 'event' && r.end && r.end > start && (r.start ?? 0) < end)
    .map((row) => ({ game, row, left: at(row.start ?? 0), right: at(row.end), before: (row.start ?? 0) < start, after: row.end > end })))
  return { dates, end, at, bars: bars.sort((a, b) => a.row.end - b.row.end) }
}
