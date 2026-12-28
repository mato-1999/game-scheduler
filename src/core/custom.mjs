// 처음 보는 API의 응답에서 할 일 목록을 찾아낸다.
import { toEnd, toTime } from './time.mjs'

const NAMES = {
  title: ['title', 'name', 'eventname', 'questname', 'contentname', 'contentsname', 'subject', 'label', 'summary', 'desc', 'description', '제목', '이름'],
  start: ['start', 'starttime', 'startdate', 'startat', 'startsat', 'dateeventstart', 'begin', 'begintime', 'activation', 'from', 'opentime', '시작', '시작일'],
  end: ['end', 'endtime', 'enddate', 'endat', 'endsat', 'dateeventend', 'finish', 'expiry', 'expires', 'expiresat', 'deadline', 'until', 'to', 'closetime', '종료', '종료일'],
  done: ['done', 'completed', 'complete', 'iscompleted', 'iscomplete', 'completeflag', 'finished', 'isfinished', 'claimed', '완료'],
  link: ['url', 'link', 'href'],
}
const plain = (k) => k.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export function at(data, path) {
  return path ? path.split('.').reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), data) : data
}

function guess(rows) {
  const keys = [...new Set(rows.slice(0, 20).flatMap((r) => Object.keys(r)))]
  const fields = {}
  for (const [role, names] of Object.entries(NAMES)) {
    for (const n of names) {
      const k = keys.find((key) => plain(key) === n && rows.some((r) => r[key] !== null && typeof r[key] !== 'object'))
      if (k) { fields[role] = k; break }
    }
  }
  return { keys, fields }
}

/** 응답 안의 목록 후보. 시작·종료가 있는 목록, 항목이 많은 목록 순으로 돌려준다. */
export function findLists(data) {
  const found = []
  const walk = (v, path, depth) => {
    if (depth > 5) return
    if (Array.isArray(v)) {
      const rows = v.filter(isObject)
      if (rows.length) {
        const { keys, fields } = guess(rows)
        if (fields.title) found.push({ path, count: rows.length, keys, fields })
      }
      return
    }
    if (isObject(v)) for (const [k, x] of Object.entries(v)) if (!k.includes('.')) walk(x, path ? `${path}.${k}` : k, depth + 1)
  }
  walk(data, '', 0)
  const score = (l) => (l.fields.end ? 4 : 0) + (l.fields.start ? 2 : 0) + (l.fields.done ? 1 : 0)
  return found.sort((a, b) => score(b) - score(a) || b.count - a.count)
}

const truthy = (v) => v === true || v === 1 || /^(true|1|y|yes|done|completed?)$/i.test(String(v))

export function readCustom(data, map, now, offset) {
  const list = map?.fields ? map : findLists(data)[0]
  if (!list) throw new Error('응답에서 할 일 목록을 찾지 못했어요. 제목이 들어 있는 목록이 있는 주소인지 확인해 주세요.')
  const rows = at(data, list.path)
  if (!Array.isArray(rows)) throw new Error('골라 둔 목록이 응답에 없어요. API 설정에서 목록을 다시 골라 주세요.')
  const f = list.fields
  const seen = new Map()
  const items = []
  for (const r of rows.filter(isObject)) {
    const title = String(r[f.title] ?? '').trim()
    if (!title) continue
    const start = f.start ? toTime(r[f.start], offset) : null
    const end = f.end ? toEnd(r[f.end], offset) : null
    if (end !== null && end <= now) continue
    // 같은 이름이 여러 번 나와도 체크가 섞이지 않게 한다.
    const base = String(r.id ?? r.uid ?? `${title}/${start ?? ''}`)
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const link = f.link && /^https:\/\//.test(String(r[f.link])) ? String(r[f.link]) : null
    items.push({ id: n ? `${base}#${n}` : base, title: title.slice(0, 200), start, end, link, ...(f.done ? { tracked: true, done: truthy(r[f.done]) } : {}) })
  }
  return items
}
