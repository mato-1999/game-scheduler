const api = window.api
const $ = (id) => document.getElementById(id)
const main = $('main')
let state = null
let page = { name: 'all' }
/** 접어 둔 "완료" 목록을 펼친 게임. */
const opened = new Set()

/** 요소를 만든다. 바깥에서 온 글은 언제나 텍스트로만 들어간다. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false))
  return el
}

let toastTimer, searchTimer
function toast(message) {
  $('toast').textContent = message
  $('toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 5000)
}
const run = (p) => p.catch((e) => toast(e.message))
const go = (next) => { page = next; draw(); main.scrollTop = 0; main.focus() }
const markOf = (g) => (preset(g.preset).added ? [...g.name][0] : preset(g.preset).mark)
const preset = (id) => state.presets.find((p) => p.id === id)

// ── 시간 표시 ───────────────────────────────────────────
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
function span(ms) {
  const m = Math.max(1, Math.floor(ms / MIN))
  if (m < 60) return `${m}분`
  if (m < 1440) return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`
  return `${Math.floor(m / 1440)}일`
}
const clock = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
const day = (t) => new Date(t).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })

function when(r) {
  const now = Date.now()
  if (r.times) return r.next ? { text: clock(r.next), title: r.times.map(clock).join(', ') } : { text: '오늘 끝' }
  if (r.upcoming) return { text: `${r.start - now < DAY ? span(r.start - now) : `${Math.ceil((r.start - now) / DAY)}일`} 뒤 시작`, title: new Date(r.start).toLocaleString('ko-KR') }
  if (r.progress && !r.done) return { text: `${r.progress[0].toLocaleString()} / ${r.progress[1].toLocaleString()}` }
  if (r.kind === 'event' || r.once) {
    if (r.end) return { text: `${span(r.end - now)} 남음`, title: `${new Date(r.end).toLocaleString('ko-KR')}까지`, soon: r.end - now < 2 * DAY && !r.done }
    if (r.posted) return { text: day(r.posted) }
  }
  return null
}

// ── 할 일 ───────────────────────────────────────────────
function row(g, r) {
  const w = when(r)
  const words = h('span', { class: 'words' }, h('span', { class: 'title' }, r.title), r.note && h('span', { class: 'note' }, r.note))
  const cls = ['row', r.done && 'done', r.upcoming && 'upcoming', r.info && 'info', r.next === null && 'past'].filter(Boolean).join(' ')
  const side = [
    w && h('span', { class: w.soon ? 'when soon' : 'when', title: w.title }, w.text),
    r.link && h('button', { class: 'mini', title: '자세히 보기', 'aria-label': `${r.title} 자세히 보기`, onclick: () => run(api.open(r.link)) }, '↗'),
    r.own && h('button', { class: 'mini drop', title: '목록에서 빼기', 'aria-label': `${r.title} 빼기`, onclick: () => run(api.removeTask(g.id, r.id.slice(4))) }, '✕'),
  ]
  if (r.info || r.upcoming || r.times) return h('li', { class: cls }, h('span', { class: 'dot', 'aria-hidden': 'true' }), words, side)
  const box = h('input', {
    type: 'checkbox', checked: r.done, disabled: Boolean(r.tracked), 'data-focus': `${g.id}/${r.key}`,
    onchange: (e) => run(api.check(g.id, r.key, e.target.checked)),
  })
  return h('li', { class: r.tracked ? `${cls} auto` : cls }, h('label', { title: r.tracked ? '플레이어 정보에서 확인해 저절로 체크돼요' : undefined }, box, h('span', { class: 'box', 'aria-hidden': 'true' }), words), side)
}

const LABEL = { daily: '일일', weekly: '주간', schedule: '오늘 열리는 콘텐츠', event: '이벤트' }
function sections(g, short) {
  const terms = preset(g.preset).terms
  const out = []
  for (const kind of ['daily', 'weekly', 'schedule', 'event']) {
    let rows = g.rows.filter((r) => r.kind === kind)
    if (short) rows = rows.filter((r) => !r.done && !r.upcoming && r.next !== null)
    if (!rows.length) continue
    const todo = rows.filter((r) => !r.done)
    const reset = g.resets[kind]
    const groups = [...new Set(todo.map((r) => r.group))]
    out.push(h('section', { class: `kind ${kind}` },
      h('h3', {}, h('span', {}, terms[kind] ?? LABEL[kind]), reset && h('small', { title: new Date(reset).toLocaleString('ko-KR') }, `초기화 ${span(reset - Date.now())} 뒤`)),
      groups.length > 1 || (groups[0] && !short)
        ? groups.map((name) => [name && h('h4', {}, name), h('ul', {}, todo.filter((r) => r.group === name).map((r) => row(g, r)))])
        : todo.length ? h('ul', {}, todo.map((r) => row(g, r))) : h('p', { class: 'clear' }, '모두 끝냈어요')))
  }
  return out
}

function status(g) {
  const p = preset(g.preset)
  return [
    g.error && h('p', { class: 'error', role: 'alert' }, g.error, g.fetchedAt ? ` 마지막으로 불러온 내용을 보여 드려요.` : '',
      p.needsKey && h('button', { onclick: () => go({ name: 'edit', id: g.id }) }, '설정 열기')),
    g.liveError && h('p', { class: 'error', role: 'alert' }, g.liveError, h('button', { onclick: () => run(api.link(g.id)) }, '다시 연결')),
    g.loading && !g.fetchedAt && h('p', { class: 'hint' }, '불러오는 중이에요…'),
  ]
}

function addTask(g) {
  const kind = h('select', { 'aria-label': '주기' }, ['daily', 'weekly', 'event'].map((k) => h('option', { value: k }, LABEL[k])))
  const title = h('input', { placeholder: '할 일 추가', 'aria-label': '할 일 이름', maxlength: '100', required: true, 'data-focus': 'add-title' })
  const end = h('input', { type: 'date', 'aria-label': '종료일', title: '종료일', hidden: true })
  kind.addEventListener('change', () => { end.hidden = kind.value !== 'event' })
  return h('form', { class: 'addtask', onsubmit: (e) => {
    e.preventDefault()
    const t = { kind: kind.value, title: title.value, end: end.value }
    title.value = ''
    run(api.task(g.id, t))
  } }, kind, title, end, h('button', {}, '추가'))
}

function drawGame(g) {
  const p = preset(g.preset)
  const daily = g.rows.filter((r) => r.kind === 'daily' && !r.info)
  const done = daily.filter((r) => r.done).length
  const finished = g.rows.filter((r) => r.done)
  const release = g.preset === 'ananta' && g.rows.find((r) => r.id === 'release' && r.upcoming)
  main.append(h('article', { class: 'game', 'data-theme': g.preset },
    h('header', { class: 'hero' },
      h('div', { class: 'mark', 'aria-hidden': 'true' }, p.mark),
      h('div', {}, h('p', { class: 'over' }, p.terms.head ?? '오늘 할 일'), h('h2', {}, g.name)),
      release ? h('div', { class: 'big' }, `D-${Math.ceil((release.start - Date.now()) / DAY)}`)
        : daily.length ? h('div', { class: 'big', 'aria-label': `일일 할 일 ${daily.length}개 중 ${done}개 완료` }, String(done), h('small', {}, `/${daily.length}`)) : null,
      daily.length ? h('progress', { max: String(daily.length), value: String(done), 'aria-hidden': 'true' }) : null),
    status(g),
    p.player && !g.linked && h('div', { class: 'link' }, h('p', {}, h('b', {}, '계정을 연결하면 저절로 체크돼요'), 'HoYoLAB 공식 사이트 창에서 직접 로그인해요. 비공식 연결 방식이라 이용 약관과 맞지 않을 수 있어요.'), h('button', { onclick: () => run(api.link(g.id)) }, '계정 연결')),
    g.linked && g.liveAt ? h('p', { class: 'live' }, `${g.player} · ${clock(g.liveAt)} 기준 자동 체크`) : null,
    sections(g, false),
    !g.rows.length && !g.loading && !g.error && h('p', { class: 'hint' }, '아직 할 일이 없어요. 아래에서 직접 추가할 수 있어요.'),
    finished.length ? h('details', { class: 'finished', open: opened.has(g.id), ontoggle: (e) => { if (e.target.open) opened.add(g.id); else opened.delete(g.id) } },
      h('summary', {}, `완료 ${finished.length}개`), h('ul', {}, finished.map((r) => row(g, r)))) : null,
    addTask(g),
    h('footer', {},
      p.page && h('button', { onclick: () => run(api.open(p.page)) }, '공식 이벤트 페이지 ↗'),
      g.linked && h('button', { onclick: () => run(api.unlink(g.id)) }, '연결 끊기'),
      h('button', { onclick: () => go({ name: 'edit', id: g.id }) }, '게임 설정'),
      h('span', {}, [g.fetchedAt && `${clock(g.fetchedAt)}에 확인`, p.credit].filter(Boolean).join(' · ')))))
}

function drawAll() {
  for (const g of state.games) {
    const rows = sections(g, true)
    main.append(h('article', { class: 'game short', 'data-theme': g.preset },
      h('button', { class: 'strip', onclick: () => go({ name: 'game', id: g.id }) },
        h('span', { class: 'mark', 'aria-hidden': 'true' }, markOf(g)), h('b', {}, g.name), h('span', { class: 'left' }, g.left ? `${g.left}개 남음` : '완료')),
      status(g), rows.length || g.error || g.loading ? rows : h('p', { class: 'clear' }, g.rows.some((r) => r.done) ? '모두 끝냈어요' : '지금 할 일이 없어요')))
  }
}

// ── 가이드 ──────────────────────────────────────────────
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint))

function drawGuide() {
  const have = new Set(state.games.map((g) => g.preset))
  const picked = page.picked ??= new Set()
  const tile = (p) => {
    const added = have.has(p.id)
    return h('button', {
      class: 'tile', 'data-theme': p.id, 'aria-pressed': String(picked.has(p.id)), disabled: added, 'data-focus': `tile-${p.id}`,
      onclick: () => { if (picked.has(p.id)) picked.delete(p.id); else picked.add(p.id); draw() },
    }, h('span', { class: 'mark', 'aria-hidden': 'true' }, p.mark), h('b', {}, p.name), h('small', {}, added ? '추가됨' : p.gives), (p.player || p.auto) && h('em', {}, '자동 체크'))
  }
  const flat = (t) => t.toLowerCase().replace(/[\s:·]/g, '')
  const list = state.presets.filter((p) => !p.added)
  const box = h('input', { type: 'search', placeholder: '게임 이름으로 찾기 (예: 젠존제, 블아)', 'aria-label': '게임 검색', value: page.term ?? '', 'data-focus': 'search' })
  const results = h('div', { class: 'results' })
  const add = (p, name, config) => go({ name: 'setup', queue: [...list.filter((x) => picked.has(x.id)).map((x) => ({ id: x.id })), { id: p, name, config }], at: 0 })
  const show = () => {
    const term = page.term ?? ''
    const q = flat(term)
    const hit = list.filter((p) => !q || flat(`${p.name}|${p.alias}`).includes(q))
    const more = q ? hit : hit.filter((p) => p.featured)
    const rest = q ? [] : hit.filter((p) => !p.featured)
    results.replaceChildren(...[
      more.length ? h('div', { class: 'tiles' }, more.map(tile)) : null,
      rest.length ? h('h3', {}, '다른 게임') : null, rest.length ? h('div', { class: 'tiles' }, rest.map(tile)) : null,
      q ? h('h3', {}, '스팀에서 찾은 게임') : null,
      q ? h('div', { class: 'steam', 'aria-live': 'polite' }, page.found?.term === term
        ? (page.found.error ? h('p', { class: 'hint' }, page.found.error) : page.found.list.length ? page.found.list.map((f) => h('button', { class: 'wide', disabled: f.added, onclick: () => add('steam', f.name, { app: f.app }) }, h('b', {}, f.name), h('span', {}, f.added ? '추가됨' : '추가'))) : h('p', { class: 'hint' }, '스팀에는 없어요.'))
        : h('p', { class: 'hint' }, '찾는 중이에요…')) : null,
      q ? h('button', { class: 'wide', onclick: () => add('manual', term.trim(), {}) }, h('b', {}, `“${term.trim()}” 직접 추가`), h('span', {}, '할 일을 직접 적기')) : null,
    ].filter(Boolean))
  }
  box.addEventListener('input', () => {
    page.term = box.value
    show()
    clearTimeout(searchTimer)
    const term = box.value
    if (!flat(term)) return
    searchTimer = setTimeout(async () => {
      let found
      try { found = { term, list: await api.search(term) } } catch (e) { found = { term, list: [], error: e.message } }
      if (page.name !== 'guide' || page.term !== term) return
      page.found = found
      show()
    }, 400)
  })
  show()
  main.append(h('div', { class: 'form' },
    h('h2', {}, '어떤 게임을 하고 있나요?'),
    h('p', { class: 'hint' }, '여러 개를 고를 수 있어요. 고른 게임마다 할 일을 한 번씩 확인하면 끝나요.'),
    box, results,
    h('button', { class: 'wide', onclick: () => go({ name: 'custom' }) }, h('b', {}, 'API 직접 입력'), h('span', {}, '주소와 키로 연결')),
    h('div', { class: 'actions sticky' },
      state.games.length ? h('button', { onclick: () => go({ name: 'all' }) }, '취소') : null,
      h('button', { class: 'primary', disabled: !picked.size, onclick: () => go({ name: 'setup', queue: list.filter((p) => picked.has(p.id)).map((p) => ({ id: p.id })), at: 0 }) },
        picked.size ? `${picked.size}개 게임 설정하기` : '게임을 골라 주세요'))))
}

function drawSetup() {
  const want = page.queue[page.at]
  const p = preset(want.id)
  const name = want.name ?? p.name
  const reset = p.added && h('input', { type: 'time', value: '05:00' })
  const link = p.player && h('input', { type: 'checkbox' })
  const boxes = p.tasks.map(([kind, title, on, task]) => ({ kind, title, task, input: h('input', { type: 'checkbox', checked: Boolean(on) }) }))
  const key = p.needsKey && h('input', { type: 'password', autocomplete: 'off', required: true })
  const extra = p.fields.map((f) => [f, h('input', { maxlength: '300' })])
  const last = page.at === page.queue.length - 1
  const next = async () => {
    const config = { ...want.config, ...(reset ? { resetAt: reset.value } : {}), ...Object.fromEntries(extra.map(([f, i]) => [f.id, i.value])) }
    const id = await api.add({ preset: p.id, name, key: key ? key.value : '', config, tasks: boxes.filter((b) => b.input.checked).map(({ kind, title, task }) => ({ kind, title, task })) })
    advance()
    if (link && link.checked) run(api.link(id))
  }
  const advance = () => go(last ? { name: 'all' } : { ...page, at: page.at + 1 })
  const group = (kind) => {
    const items = boxes.filter((b) => b.kind === kind)
    return items.length ? h('fieldset', {}, h('legend', {}, p.terms[kind] ?? LABEL[kind]), items.map((b) => h('label', { class: 'pick' }, b.input, h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', {}, b.title)))) : null
  }
  main.append(h('form', { class: 'game setup', 'data-theme': p.id, onsubmit: (e) => {
    e.preventDefault()
    e.submitter.disabled = true
    next().catch((x) => { toast(x.message); e.submitter.disabled = false })
  } },
    h('header', { class: 'hero' }, h('div', { class: 'mark', 'aria-hidden': 'true' }, p.mark), h('div', {}, h('p', { class: 'over' }, `${page.at + 1} / ${page.queue.length}`), h('h2', {}, name))),
    h('p', { class: 'hint' }, p.about),
    p.needsKey && h('fieldset', {}, h('legend', {}, '키 준비'),
      h('ol', {}, h('li', {}, '아래 버튼으로 공식 사이트를 열고 로그인해요.'), h('li', {}, '키를 만든 뒤 복사해요.'), h('li', {}, '여기에 붙여 넣어요. 키는 이 컴퓨터에 암호화해 저장돼요.')),
      h('button', { type: 'button', onclick: () => run(api.open(p.keyUrl)) }, '키 만드는 곳 열기 ↗'), field(p.keyLabel, key)),
    extra.map(([f, i]) => field(f.label, i, f.hint)),
    link && h('fieldset', {}, h('legend', {}, '플레이어 정보'), h('label', { class: 'pick' }, link, h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', {}, 'HoYoLAB 계정을 연결해 저절로 체크하기')),
      h('p', { class: 'hint' }, '공식 사이트 창에서 직접 로그인해요. 비공식 연결 방식이라 이용 약관과 맞지 않을 수 있어요. 나중에 연결해도 돼요.')),
    reset && field('매일 초기화 시각', reset, '이 시각이 지나면 체크가 풀려요. 주간은 월요일 기준이에요.'),
    boxes.length ? h('p', { class: 'ask' }, '챙길 일을 골라 주세요. 나중에 바꿀 수 있어요.') : null,
    group('daily'), group('weekly'),
    h('div', { class: 'actions sticky' }, h('button', { type: 'button', onclick: advance }, '건너뛰기'), h('button', { class: 'primary' }, last ? '시작하기' : '다음 게임'))))
}

// ── API 직접 입력과 게임 설정 ────────────────────────────
function customFields(config, id) {
  const url = h('input', { type: 'url', required: true, placeholder: 'https://', value: config.url ?? '' })
  const header = h('input', { placeholder: '예: Authorization', value: config.header ?? '' })
  const key = h('input', { type: 'password', autocomplete: 'off', placeholder: id ? '바꿀 때만 입력' : '' })
  const kind = h('select', {}, ['event', 'daily', 'weekly'].map((k) => h('option', { value: k, selected: k === config.kind }, LABEL[k])))
  const reset = h('input', { type: 'time', value: config.resetAt || '00:00' })
  let map = config.map
  const read = () => ({ url: url.value, header: header.value, kind: kind.value, resetAt: reset.value, map })
  const out = h('div', { class: 'found', 'aria-live': 'polite' })
  const show = (lists) => {
    const pick = h('select', {}, lists.map((l, i) => h('option', { value: String(i) }, `${l.path || '(맨 바깥)'} · ${l.count}개`)))
    const body = h('div')
    const fill = () => {
      const l = lists[pick.value]
      map = { path: l.path, fields: { ...l.fields } }
      const sample = h('ul')
      const redraw = () => sample.replaceChildren(...l.sample.map((s) => h('li', {}, h('b', {}, s[map.fields.title] || '(제목 없음)'), ` ${[s[map.fields.start], s[map.fields.end]].filter(Boolean).join(' ~ ')}`)))
      const choose = (role, label, need) => field(label, h('select', { onchange: (e) => { if (e.target.value) map.fields[role] = e.target.value; else delete map.fields[role]; redraw() } },
        !need && h('option', { value: '' }, '없음'), l.keys.map((k) => h('option', { value: k, selected: map.fields[role] === k }, k))))
      redraw()
      body.replaceChildren(h('div', { class: 'cols' }, choose('title', '제목', true), choose('start', '시작'), choose('end', '종료'), choose('done', '완료 여부')), h('p', { class: 'hint' }, '이렇게 읽혀요'), sample)
    }
    pick.addEventListener('change', fill)
    fill()
    out.replaceChildren(field('찾은 목록', pick), body)
  }
  const test = h('button', { type: 'button', onclick: async () => {
    test.disabled = true
    out.replaceChildren(h('p', { class: 'hint' }, '응답을 살펴보는 중이에요…'))
    try { show(await api.preview(read(), key.value, id)) } catch (e) { out.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message)) }
    test.disabled = false
  } }, '응답 확인하기')
  const nodes = [
    field('API 주소', url, 'https 주소여야 해요. 키를 주소에 넣는 API라면 그 자리에 {key}라고 적어요.'),
    h('div', { class: 'cols' }, field('키 (있으면)', key), field('키를 넣을 헤더', header)),
    h('div', { class: 'cols' }, field('항목 종류', kind), field('매일 초기화 시각', reset)), test, out,
  ]
  return { nodes, read, key }
}

function submit(work) {
  return (e) => {
    e.preventDefault()
    e.submitter.disabled = true
    work().catch((x) => { toast(x.message); e.submitter.disabled = false })
  }
}

function drawCustom() {
  const name = h('input', { required: true, maxlength: '40' })
  const c = customFields({})
  main.append(h('form', { class: 'form', onsubmit: submit(async () => {
    const id = await api.add({ preset: 'custom', name: name.value, key: c.key.value, config: c.read(), tasks: [] })
    go({ name: 'game', id })
  }) }, h('h2', {}, 'API 직접 입력'), h('p', { class: 'hint' }, preset('custom').about), field('게임 이름', name), c.nodes,
  h('div', { class: 'actions sticky' }, h('button', { type: 'button', onclick: () => go({ name: 'guide' }) }, '뒤로'), h('button', { class: 'primary' }, '추가'))))
}

function drawEdit(g) {
  const p = preset(g.preset)
  const name = h('input', { required: true, maxlength: '40', value: g.name })
  const c = g.preset === 'custom' ? customFields(g.config, g.id) : null
  const key = c ? c.key : p.needsKey ? h('input', { type: 'password', autocomplete: 'off', placeholder: g.hasKey ? '저장됨 · 바꿀 때만 입력' : '' }) : null
  const extra = p.fields.map((f) => [f, h('input', { maxlength: '300', value: g.config[f.id] ?? '' })])
  const reset = p.added && !c && h('input', { type: 'time', value: g.config.resetAt || '00:00' })
  let sure = false
  const back = () => go({ name: 'game', id: g.id })
  main.append(h('form', { class: 'form', onsubmit: submit(async () => {
    await api.save(g.id, { name: name.value, key: key ? key.value : '', config: c ? c.read() : { ...g.config, ...(reset ? { resetAt: reset.value } : {}), ...Object.fromEntries(extra.map(([f, i]) => [f.id, i.value])) } })
    back()
  }) },
    h('h2', {}, `${g.name} 설정`), h('p', { class: 'hint' }, p.about), field('이름', name),
    c ? c.nodes : key && [field(p.keyLabel, key), h('button', { type: 'button', onclick: () => run(api.open(p.keyUrl)) }, '키 만드는 곳 열기 ↗')],
    extra.map(([f, i]) => field(f.label, i, f.hint)),
    reset && field('매일 초기화 시각', reset),
    h('div', { class: 'cols' }, h('button', { type: 'button', onclick: () => run(api.move(g.id, -1)) }, '순서 위로'), h('button', { type: 'button', onclick: () => run(api.move(g.id, 1)) }, '순서 아래로')),
    h('button', { type: 'button', class: 'danger', onclick: (e) => {
      if (!sure) { sure = true; e.target.textContent = '체크 기록과 키도 지워져요. 한 번 더 누르면 지워요'; return }
      run(api.remove(g.id).then(() => go({ name: 'all' })))
    } }, '이 게임 지우기'),
    h('div', { class: 'actions sticky' }, h('button', { type: 'button', onclick: back }, '취소'), h('button', { class: 'primary' }, '저장'))))
}

function drawPrefs() {
  const { prefs, canAutoStart } = state
  main.append(h('div', { class: 'form' }, h('h2', {}, '설정'),
    h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: prefs.pinned, onchange: (e) => run(api.prefs({ pinned: e.target.checked })) }), h('span', { class: 'box' }), h('span', {}, '팝업을 항상 위에 두기')),
    canAutoStart && h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: prefs.autoStart, onchange: (e) => run(api.prefs({ autoStart: e.target.checked })) }), h('span', { class: 'box' }), h('span', {}, '윈도우를 켤 때 함께 시작')),
    field('할 일이 남아 있으면 다시 알려 줄 시각', h('input', { type: 'time', value: prefs.remindAt, onchange: (e) => run(api.prefs({ remindAt: e.target.value })) }), '비워 두면 게임이 초기화될 때만 팝업이 떠요.'),
    h('p', { class: 'hint' }, '각 게임의 이름과 상표는 해당 회사의 것이고, 이 프로그램은 팬이 만든 비공식 도구예요.')))
}

// ── 그리기 ──────────────────────────────────────────────
function drawRail() {
  const tab = (label, name, id, extra = {}) => h('button', { 'aria-current': page.name === name && page.id === id ? 'page' : undefined, onclick: () => go({ name, id }), 'data-focus': `rail-${name}-${id ?? ''}`, ...extra }, label)
  $('rail').replaceChildren(
    tab('전체', 'all'),
    ...state.games.map((g) => tab([h('span', { class: 'mark' }, markOf(g)), g.left ? h('i', {}, String(g.left)) : null], 'game', g.id,
      { 'data-theme': g.preset, title: g.name, 'aria-label': `${g.name}, ${g.left}개 남음` })),
    h('span', { class: 'gap' }), tab('추가', 'guide', undefined, { title: '게임 추가', 'aria-label': '게임 추가' }), tab('설정', 'prefs'))
}

function draw() {
  const focus = document.activeElement?.dataset?.focus
  const typed = document.activeElement?.dataset?.focus === 'add-title' ? document.activeElement.value : ''
  const scroll = main.scrollTop
  if (!state.games.length && ['all', 'game', 'edit'].includes(page.name)) page = { name: 'guide' }
  const g = page.id && state.games.find((x) => x.id === page.id)
  if (['game', 'edit'].includes(page.name) && !g) page = { name: 'all' }
  main.replaceChildren()
  ;({ all: drawAll, game: () => drawGame(g), guide: drawGuide, setup: drawSetup, custom: drawCustom, edit: () => drawEdit(g), prefs: drawPrefs })[page.name]()
  chrome()
  main.scrollTop = scroll
  if (focus) {
    const el = document.querySelector(`[data-focus="${CSS.escape(focus)}"]`)
    if (el) { if (typed) el.value = typed; el.focus({ preventScroll: true }) }
  }
}
function chrome() {
  drawRail()
  const left = state.games.reduce((n, g) => n + g.left, 0)
  $('count').textContent = state.games.length ? (left ? `${left}개 남음` : '모두 완료') : ''
  $('pin').setAttribute('aria-pressed', String(state.prefs.pinned))
  $('refresh').classList.toggle('spin', state.games.some((g) => g.loading))
}

$('refresh').onclick = () => run(api.refresh())
$('pin').onclick = () => run(api.prefs({ pinned: !state.prefs.pinned }))
$('close').onclick = () => run(api.hide())
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') run(api.hide()) })
api.onState((s) => {
  state = s
  // 적는 중인 화면은 새 소식이 와도 다시 그리지 않는다.
  if (['all', 'game'].includes(page.name) && !(main.querySelector('.addtask input')?.value)) draw()
  else chrome()
})
state = await api.state()
draw()
