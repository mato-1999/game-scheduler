// 화면을 확인할 때 쓰는 견본 응답. 실제 API와 같은 모양이고 값은 꾸며 낸 것이다.
import { readFileSync } from 'node:fs'
const now = Math.floor(Date.now() / 1000), D = 86400
const cal = (names, challenge) => ({ events: names.map((name, i) => ({ id: i + 1, name, start_time: now - D, end_time: now + D * (i * 4 + 1) + 7200 })), banners: [], challenges: [{ id: 0, name: challenge, start_time: now - D, end_time: now + 9 * D }] })
const kst = (s) => { const d = new Date((s + 9 * 3600) * 1000); return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(목) 10:00` }
const stamp = (s) => new Date((s + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ')
const wishes = Array.from({ length: 34 }, (_, i) => ({ id: String(9000 - i), time: stamp(now - Math.floor(i / 10) * 9 * D), rank_type: i === 4 || i === 27 ? '5' : '3', name: i === 4 ? '견본 캐릭터' : '견본 무기' }))
const crystals = [{ id: '70003', datetime: stamp(now - D), add_num: 3880 }, { id: '70002', datetime: stamp(now - 20 * D), add_num: 777 }, { id: '70001', datetime: stamp(now - 40 * D), add_num: -160 }]
const after = (list) => (url) => { const end = new URL(url).searchParams.get('end_id'); return { retcode: 0, data: { list: list.filter((x) => end === '0' || Number(x.id) < Number(end)).slice(0, 20) } } }
const routes = [
  [/genAuthKey/, { retcode: 0, data: { authkey: 'a%2Bb' } }],
  [/getGachaLog.*[?&]gacha_type=301/, after(wishes)],
  [/get(Ld)?GachaLog/, after([])],
  [/GetCrystalLog/, after(crystals)],
  [/itunes/, { results: [{ trackId: 1517783697, artworkUrl100: 'https://example.com/icon/100x100bb.png' }] }],
  [/example\.com\/icon/, readFileSync(new URL('../build/icon.png', import.meta.url))],
  [/storesearch/, { items: [{ type: 'app', id: 1973530, name: 'Limbus Company' }, { type: 'app', id: 999001, name: '견본 스팀 게임' }] }],
  [/getGameRecordCard/, { retcode: 0, data: { list: [{ game_id: 2, game_role_id: '800000001', region: 'os_asia', nickname: '견본', level: 58 }] } }],
  [/dailyNote/, { retcode: 0, data: { finished_task_num: 4, total_task_num: 4, is_extra_task_reward_received: false, current_resin: 134, max_resin: 200, resin_recovery_time: '31680', max_expedition_num: 5, expeditions: [{ status: 'Ongoing' }, { status: 'Finished' }], remain_resin_discount_num: 1, resin_discount_num_limit: 3 } }],
  [/genshin/, cal(['견본 이벤트: 눈 덮인 길', '견본 이벤트: 별의 노래'], '나선 비경')],
  [/zenless/, cal(['견본 이벤트: 심야 상영', '견본 이벤트: 볼륨 업'], '시유 방어전')],
  [/starrail/, cal(['견본 이벤트: 차원 분열'], '혼돈의 기억')],
  [/config\.min/, { Regions: [{ Name: 'Global', CurrentEvents: [{ event: 10848, start: now - D, end: now + 9 * D }], CurrentRaid: [{ type: 'TimeAttack', raid: 55, start: now - D, end: now + D }] }] }],
  [/localization/, { EventName: { 848: '견본 이벤트: 여름 하늘' }, StageType: { TimeAttack: '종합전술시험' } }],
  [/activity_table/, { basicInfo: { a: { id: 'a', name: '견본 이벤트: 붉은 밤', displayType: 'SIDESTORY', startTime: now - D, endTime: now + 6 * D }, b: { id: 'b', name: '견본 이벤트: 다음 작전', displayType: 'MINISTORY', startTime: now + 5 * D, endTime: now + 12 * D } } }],
  [/app\/1973530/, `<rss version="2.0"><channel><item><title>견본 공지: 출석 이벤트 안내</title><description><![CDATA[기간: ${kst(now - D)} ~ ${kst(now + 8 * D)} (KST)<br>]]></description><link><![CDATA[https://example.com/a]]></link><pubDate>${new Date((now - D) * 1000).toUTCString()}</pubDate></item><item><title>견본 공지: 정기 점검 &amp; 업데이트</title><description>그림</description><link>https://example.com/b</link><pubDate>${new Date((now - 3 * D) * 1000).toUTCString()}</pubDate></item></channel></rss>`],
  [/app\/4814120/, '<rss version="2.0"><channel></channel></rss>'],
  [/example\.com\/api/, { data: { quests: [{ questName: '견본 퀘스트', startDate: '2026-01-01', endDate: '2099-01-01' }] } }],
]
export default async (url) => {
  const hit = routes.find(([r]) => r.test(url))
  const body = typeof hit?.[1] === 'function' ? hit[1](url) : hit?.[1] ?? {}
  return new Response(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body), { status: hit ? 200 : 404 })
}
