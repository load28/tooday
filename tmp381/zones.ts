import { compareZone, odd } from './page.ts';
const [k, n] = process.argv.slice(2).map(Number) as [number, number];
let zones = 0, checked = 0, wrong = 0, gaps = 0;
for (const [i, z] of Intl.supportedValuesOf('timeZone').entries()) {
  if (i % n !== k) continue;
  process.env.TZ = z; const r = compareZone(await import(`../apps/web/src/shared/time-old.ts?z=${encodeURIComponent(z)}`)); zones++; checked += r.checked; wrong += r.wrong.length; if (r.noMidnight) gaps++;
  if (r.wrong.length) console.log('## 다름', z, r.wrong.length, r.wrong.slice(0, 3).join(' ; '));
}
console.log(`## 조각 ${k}: 시간대 ${zones}, 견준 값 ${checked}, 다름 ${wrong}, 0시 없는 날이 있는 시간대 ${gaps}`);
if (k === 0) { process.env.TZ = 'Asia/Seoul'; for (const r of odd(await import('../apps/web/src/shared/time-old.ts?z=seoul'))) console.log('## node', r); }
if (k === 0) {
  const now = await import('../apps/web/src/shared/time.ts');
  process.env.TZ = 'Asia/Seoul'; const old = await import('../apps/web/src/shared/time-old.ts?z=moved');
  console.log('## 연 뒤 옮기기 전 09:00 새', now.timeToMin('09:00'), now.endTime('09:00', 30), '옛', old.timeToMin('09:00'), old.endTime('09:00', 30));
  for (const z of ['America/New_York', 'Asia/Tokyo', 'Asia/Bangkok']) { process.env.TZ = z; console.log('## 서울에서 열고', z, '09:00 새', now.timeToMin('09:00'), now.endTime('09:00', 30), '옛', old.timeToMin('09:00'), old.endTime('09:00', 30)); }
}
