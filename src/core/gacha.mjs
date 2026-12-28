// 뽑기와 결제를 원화로 환산한다.
//
// 기록은 게임마다 game.gacha에 둔다.
//  - pulls: 계정에서 받은 뽑기 [{ id, at, top?: 최고 등급 이름 }], hands: 직접 적은 뽑기 [{ id, at, count, memo }]
//  - pays: 결제 [{ id, at, won, amount?, memo, auto? }]. won이 null이면 amount(받은 재화)로 상품 값을 찾는다.
//  - gone: 지운 자동 결제의 id. 다시 받아 와도 되살리지 않는다.
//  - rate: 사람이 고친 단가 { unit, per, packs }

/** 충전 상품은 [받는 재화, 원, 이름?]. 이름이 있으면 월정액처럼 나눠 주는 상품이라 환산에는 쓰지 않는다. */
const HOYO_PACKS = [[60, 1200], [330, 5900], [1090, 19000], [2240, 37000], [3880, 65000], [8080, 119000]]
const FIRST = [120, 600, 1960, 3960, 6560, 12960]

// 2026년 12월 한국 앱스토어 가격과 첫 구매가 아닐 때 받는 양. 결제하는 곳에 따라 달라서 화면에서 고칠 수 있다.
export const RATES = {
  limbus: { unit: '광기', per: 130, packs: [[70, 1100], [325, 5100], [1170, 17000], [2470, 33000], [4745, 55000], [9685, 110000], [0, 9900, '월간 광기'], [0, 4400, '소형 월간 광기']] },
  zenless: { unit: '폴리크롬', per: 160, packs: [...HOYO_PACKS, [0, 5900, '로프넷 회원']] },
  starrail: { unit: '성옥', per: 160, packs: [...HOYO_PACKS, [0, 5900, '열차 보급 허가증']] },
  genshin: { unit: '원석', per: 160, packs: [[60, 1400], [330, 7100], [1090, 22000], [2240, 44000], [3880, 75000], [8080, 141000], [300, 7100, '공월 축복']] },
  bluearchive: { unit: '청휘석', per: 120, packs: [[60, 1500], [179, 4400], [420, 9900], [660, 15000], [1350, 29000], [2300, 49000], [4800, 99000], [0, 11000, '월간 패키지'], [0, 4400, '하프 월간 패키지']] },
  arknights: { unit: '합성옥', per: 600, note: '오리지늄 1개를 합성옥 180개로 계산해요.', packs: [[180, 1500], [2160, 9900], [4320, 19000], [9000, 37000], [16200, 65000], [33300, 119000]] },
  nte: { unit: '이상 수정', per: 160, note: '이상 수정은 뽑기 재화인 환석으로 1:1로 바꿀 수 있어요.', packs: [[330, 5900], [1090, 19000], [2240, 37000], [3880, 63000], [8080, 119000], [300, 5900, '이상 수정 채굴증']] },
  azurpromilia: { unit: '레드스톤', per: 160, note: '4,490개 상품 말고는 보너스 수량을 확인하지 못해 기본 수량으로 계산해요.', packs: [[800, 17000], [1330, 28000], [2140, 45000], [5600, 93000], [0, 5900, '월간 편지새 계약']] },
}

export const rateOf = (game) => game.gacha?.rate ?? RATES[game.preset] ?? { unit: '재화', per: 0, packs: [] }

/** 재화 1개의 값. 가장 싼 상품과 가장 비싼 상품으로 범위를 잡는다. 단가가 없으면 null. */
export function wonPerUnit(rate) {
  const each = rate.packs.filter(([amount, won, name]) => !name && amount > 0 && won > 0).map(([amount, won]) => won / amount)
  return each.length && rate.per > 0 ? { low: Math.min(...each), high: Math.max(...each) } : null
}

/** 받은 재화로 어떤 상품인지 찾는다. 첫 구매 두 배도 알아본다. */
export function payOf(pay, game) {
  if (pay.won !== null) return { won: pay.won, name: '' }
  const { packs } = rateOf(game)
  const exact = packs.find(([amount]) => amount === pay.amount)
  if (exact) return { won: exact[1], name: exact[2] ?? '' }
  const plain = packs.filter((p) => !p[2])
  const first = FIRST.indexOf(pay.amount)
  return first >= 0 && plain.length === FIRST.length ? { won: plain[first][1], name: '첫 구매' } : { won: null, name: '' }
}

const pad = (n) => String(n).padStart(2, '0')
export const monthOf = (at) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}` }
const dayOf = (at) => `${monthOf(at)}-${pad(new Date(at).getDate())}`

/** 화면에 보일 합계와 기록. 자동으로 받은 뽑기는 하루씩 묶는다. */
export function summary(game, now) {
  const { pulls = [], hands = [], pays = [] } = game.gacha ?? {}
  const rate = rateOf(game)
  const unit = wonPerUnit(rate)
  const days = new Map()
  for (const p of pulls) {
    const id = dayOf(p.at)
    const d = days.get(id) ?? { id, at: p.at, count: 0, tops: [] }
    d.at = Math.max(d.at, p.at)
    d.count++
    if (p.top) d.tops.push(p.top)
    days.set(id, d)
  }
  const rows = [
    ...[...days.values()].map((d) => ({ kind: 'pull', id: d.id, at: d.at, count: d.count, memo: d.tops.join(', '), auto: true })),
    ...hands.map((x) => ({ kind: 'pull', ...x })),
    ...pays.map((p) => { const { won, name } = payOf(p, game); return { kind: 'pay', id: p.id, at: p.at, won, amount: p.amount ?? 0, memo: p.memo || name, auto: Boolean(p.auto) } }),
  ].sort((a, b) => b.at - a.at)
  const sum = (list) => {
    const count = list.reduce((n, r) => n + (r.count ?? 0), 0)
    return { paid: list.reduce((n, r) => n + (r.won ?? 0), 0), count, worth: unit ? Math.round(count * rate.per * unit.low) : null }
  }
  const months = [...new Set(rows.map((r) => monthOf(r.at)))].map((id) => { const list = rows.filter((r) => monthOf(r.at) === id); return { id, ...sum(list), rows: list } })
  const total = sum(rows)
  return {
    rate, unit, edited: Boolean(game.gacha?.rate), months, total,
    month: months.find((m) => m.id === monthOf(now)) ?? sum([]),
    since: rows.at(-1)?.at ?? 0, tops: pulls.filter((p) => p.top).length, imported: pulls.length, unknown: rows.filter((r) => r.kind === 'pay' && r.won === null).length,
  }
}

const number = (v, max) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > max) throw new Error('숫자를 확인해 주세요.'); return n }
export function readRate(r) {
  const packs = (Array.isArray(r?.packs) ? r.packs : []).slice(0, 40).map(([amount, won, name]) => {
    const label = String(name ?? '').trim().slice(0, 40)
    return [number(amount, 1e8), number(won, 1e8), ...(label ? [label] : [])]
  }).filter(([amount, won]) => amount || won)
  return { unit: String(r?.unit ?? '').trim().slice(0, 20) || '재화', per: number(r?.per, 1e6), packs }
}

/** 직접 적은 기록 하나. */
export function readRecord(r, now) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(r?.date ?? '') ? new Date(`${r.date}T12:00:00`).getTime() : NaN
  if (Number.isNaN(at) || at > now + 86_400_000) throw new Error('날짜를 확인해 주세요.')
  const value = Math.round(number(r.value, 1e9))
  if (!value) throw new Error('0보다 큰 숫자를 적어 주세요.')
  const memo = String(r.memo ?? '').trim().slice(0, 60)
  return r.kind === 'pull' ? { at, count: value, memo } : { at, won: value, memo }
}

/** 새로 받은 기록을 합친다. 원래 있던 것은 보관 기간이 지나 서버에서 사라져도 남긴다. */
export function merge(gacha, { pulls = [], pays = [] }) {
  const add = (old = [], fresh, skip = []) => {
    const seen = new Set([...old.map((x) => x.id), ...skip])
    return [...old, ...fresh.filter((x) => !seen.has(x.id) && seen.add(x.id))]
  }
  gacha.pulls = add(gacha.pulls, pulls)
  gacha.pays = add(gacha.pays, pays, gacha.gone)
}
