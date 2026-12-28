// 화면을 확인할 때 쓰는 견본 응답. 실제 API와 같은 모양이고 값은 꾸며 낸 것이다.
const now = Math.floor(Date.now() / 1000), D = 86400
const cal = (names, challenge) => ({ events: names.map((name, i) => ({ id: i + 1, name, start_time: now - D, end_time: now + D * (i * 4 + 1) + 7200 })), banners: [], challenges: [{ id: 0, name: challenge, start_time: now - D, end_time: now + 9 * D }] })
const kst = (s) => { const d = new Date((s + 9 * 3600) * 1000); return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(목) 10:00` }
const routes = [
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
  return new Response(hit ? (typeof hit[1] === 'string' ? hit[1] : JSON.stringify(hit[1])) : '{}', { status: hit ? 200 : 404 })
}
