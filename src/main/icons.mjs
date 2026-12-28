// 게임 아이콘을 앱스토어와 스팀에서 받아 이 컴퓨터에만 보관한다. 프로그램과 저장소에는 그림을 넣지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { PRESETS } from '../core/providers.mjs'

const KEEP = 7 * 86_400_000
const MAX = 2 * 1024 * 1024
const typeOf = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png' : '')

export class Icons {
  constructor(dir, { get, request }) {
    Object.assign(this, { dir, get, request, times: new Map() })
    fs.mkdirSync(dir, { recursive: true })
    for (const f of fs.readdirSync(dir)) this.times.set(f, fs.statSync(path.join(dir, f)).mtimeMs)
  }

  /** 아직 받지 못했으면 빈 글. 그때 화면은 글자 표시를 쓴다. */
  url(preset, app) {
    const key = app ? `steam-${app}` : preset
    return this.times.has(key) ? `/icon/${key}?${Math.round(this.times.get(key))}` : ''
  }

  response(key) {
    if (!this.times.has(key)) return new Response(null, { status: 404 })
    const body = fs.readFileSync(path.join(this.dir, key))
    return new Response(body, { headers: { 'content-type': typeOf(body) } })
  }

  /** 없거나 오래된 것만 받는다. 실패하면 다음 번에 다시 해 본다. 새로 받은 것이 있으면 true. */
  async load(apps) {
    const now = Date.now()
    const old = (key) => now - (this.times.get(key) ?? 0) > KEEP
    const presets = Object.entries(PRESETS).filter(([id]) => old(id))
    const store = presets.filter(([, p]) => p.store)
    const steam = [...presets.filter(([, p]) => p.steam && !p.store).map(([id, p]) => [id, p.steam]), ...apps.map((a) => [`steam-${a}`, a]).filter(([key]) => old(key))]
    const jobs = steam.map(async ([key, app]) => [[key, (await this.get(`https://store.steampowered.com/api/appdetails?appids=${app}&filters=basic`))[app]?.data?.capsule_image]])
    if (store.length) {
      jobs.push(this.get(`https://itunes.apple.com/lookup?id=${store.map(([, p]) => p.store).join(',')}&country=kr`).then(({ results }) =>
        results.map((r) => [store.find(([, p]) => p.store === String(r.trackId))?.[0], r.artworkUrl100?.replace('100x100', '192x192')])))
    }
    const found = (await Promise.allSettled(jobs)).flatMap((r) => r.value ?? []).filter(([key, url]) => key && url)
    const saved = await Promise.allSettled(found.map(([key, url]) => this.save(key, url)))
    return saved.some((r) => r.status === 'fulfilled')
  }

  async save(key, url) {
    if (new URL(url).protocol !== 'https:') throw new Error('https가 아니다')
    const r = await this.request(url, { credentials: 'omit', signal: AbortSignal.timeout(60_000) })
    const body = Buffer.from(await r.arrayBuffer())
    if (!r.ok || body.length > MAX || !typeOf(body)) throw new Error('그림이 아니다')
    fs.writeFileSync(path.join(this.dir, key), body)
    this.times.set(key, Date.now())
  }
}
