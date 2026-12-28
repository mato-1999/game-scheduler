// 설정과 체크 기록을 사용자 폴더의 파일 하나에 보관한다. API 키는 운영체제 기능으로 암호화해 넣는다.
import fs from 'node:fs'
import { PRESETS } from '../core/providers.mjs'

const EMPTY = { games: [], away: [], prefs: { pinned: false, remindAt: '', autoStart: false } }

/** 이제 다루지 않는 게임(0.1.0의 로스트아크, 길드워2, 워프레임)은 적어 둔 할 일을 살려 직접 추가한 게임으로 바꾼다. */
const known = (g) => {
  if (Object.hasOwn(PRESETS, g.preset)) return g
  const { secret, error, ...rest } = g
  return { ...rest, preset: 'manual', config: { resetAt: '05:00' }, items: [] }
}

export class Store {
  constructor(file, crypto) {
    this.file = file
    this.crypto = crypto
    this.data = structuredClone(EMPTY)
    let text = null
    try { text = fs.readFileSync(file, 'utf8') } catch { return }
    try {
      const d = JSON.parse(text)
      this.data = { games: (Array.isArray(d.games) ? d.games : []).map(known), away: (Array.isArray(d.away) ? d.away : []).map(known), prefs: { ...EMPTY.prefs, ...d.prefs } }
    } catch {
      // 망가진 파일은 덮어쓰지 않고 옆에 남겨 둔다.
      fs.renameSync(file, `${file}.broken-${Date.now()}`)
    }
  }

  save() {
    const temp = `${this.file}.tmp`
    fs.writeFileSync(temp, JSON.stringify(this.data), { mode: 0o600 })
    fs.renameSync(temp, this.file)
  }

  game(id) {
    const g = this.data.games.find((x) => x.id === id)
    if (!g) throw new Error('게임을 찾지 못했어요.')
    return g
  }

  seal(key) {
    if (!this.crypto.isEncryptionAvailable()) throw new Error('이 컴퓨터에서 키를 암호화할 수 없어 저장하지 않았어요.')
    return this.crypto.encryptString(key).toString('base64')
  }

  key(game) {
    if (!game.secret) return ''
    try { return this.crypto.decryptString(Buffer.from(game.secret, 'base64')) } catch { throw new Error('저장된 키를 읽지 못했어요. 키를 다시 넣어 주세요.') }
  }
}
