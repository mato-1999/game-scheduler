// 사람이 동의했을 때만, 이 컴퓨터에 설치된 게임의 이름을 찾는다. 게임 폴더와 파일은 열지 않고 아무것도 밖으로 보내지 않는다.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { PRESETS } from '../core/providers.mjs'

const HYP = { hk4e_global: 'genshin', hkrpg_global: 'starrail', nap_global: 'zenless' }
/** 게임이 아닌 스팀 항목. */
const TOOLS = /^(steamworks|steam linux runtime|proton|steamvr)/i

/** 설치 목록의 이름을 다루는 게임과 짝짓는다. 이름 전체가 같아야 한다("명일방주: 엔드필드"는 명일방주가 아니다). */
export function presetOf(name) {
  const flat = name.toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^\p{L}\p{N}]/gu, '').replace(/(pc버전|pc|kr|global)$/, '')
  return Object.keys(PRESETS).find((id) => PRESETS[id].pc?.split('|').includes(flat))
}

const value = (text, key) => new RegExp(`"${key}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'g')[Symbol.matchAll](text)
const plain = (m) => m[1].replace(/\\(.)/g, '$1')

/** 스팀의 모든 라이브러리에 설치된 게임. */
export function steamGames(root) {
  const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return '' } }
  const dirs = new Map()
  for (const d of [root, ...[...value(read(path.join(root, 'steamapps', 'libraryfolders.vdf')), 'path')].map(plain)]) dirs.set(path.resolve(d).toLowerCase(), d)
  const apps = new Map()
  for (const d of dirs.values()) {
    let files = []
    try { files = fs.readdirSync(path.join(d, 'steamapps')).filter((f) => /^appmanifest_\d+\.acf$/.test(f)) } catch { /* 지금 연결되지 않은 드라이브 */ }
    for (const f of files) {
      const text = read(path.join(d, 'steamapps', f))
      const [name] = [...value(text, 'name')].map(plain)
      if (name && !TOOLS.test(name)) apps.set(f.match(/\d+/)[0], name)
    }
  }
  return [...apps].map(([app, name]) => ({ app, name }))
}

// 한글 이름이 깨지지 않도록 UTF-8로 받는다.
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$u = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$names = @(Get-ItemProperty "HKCU:\\$u", "HKLM:\\$u", 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ForEach-Object { $_.DisplayName } | Where-Object { $_ })
$hyp = @(Get-ItemProperty 'HKCU:\\Software\\Cognosphere\\HYP\\1_0\\*' | Where-Object { $_.GameInstallPath -and (Test-Path -LiteralPath $_.GameInstallPath) } | ForEach-Object { $_.PSChildName })
$steam = (Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam').SteamPath
ConvertTo-Json -Compress @{ names = $names; hyp = $hyp; steam = "$steam" }`

async function windows() {
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })
  return JSON.parse(stdout)
}

/** 다루는 게임(presets)과 그 밖의 스팀 게임(others). */
export async function findInstalled() {
  const { names, hyp, steam } = process.platform === 'win32' ? await windows() : { names: [], hyp: [], steam: ['.steam/steam', '.local/share/Steam'].map((d) => path.join(os.homedir(), d)).find((d) => fs.existsSync(d)) }
  const presets = new Set([...hyp.map((k) => HYP[k]), ...names.map(presetOf)].filter(Boolean))
  const others = []
  for (const g of steam ? steamGames(steam) : []) {
    const id = Object.keys(PRESETS).find((k) => PRESETS[k].steam === g.app) ?? presetOf(g.name)
    if (id) presets.add(id)
    else others.push(g)
  }
  return { presets: [...presets], others }
}
