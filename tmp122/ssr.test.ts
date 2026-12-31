import { test } from 'bun:test';
import { gate, sees, signup, V, w, waitFor, web } from './base.ts';
const get = async (path: string, extra: Record<string, string> = {}) => { gate.seen.length = 0; const t = performance.now(); try { const r = await fetch(`http://localhost:4100${path}`, { redirect: 'manual', headers: { host: 'app.tooday.test:4100', ...extra }, signal: AbortSignal.timeout(45_000) }); const head = performance.now() - t; const html = await r.text(); return `${r.status} 첫 머리 ${Math.round(head)}ms 끝 ${Math.round(performance.now() - t)}ms, 로그인칸 ${html.includes('name="email"')} 확인중 ${html.includes('로딩 중')}, SSR→BFF ${gate.seen.filter((s) => s.side === 'ssr').length}개`; } catch (e) { return `${(e as Error).name} ${Math.round(performance.now() - t)}ms`; } };
const paths = ['/login', '/signup', '/', '/today', '/projects'];
test('문서', async () => {
  for (const p of paths) await get(p);
  for (const p of paths) console.log(`M|${V} BFF 정상 ${p}: ${await get(p)}`);
  const times: number[] = []; for (let i = 0; i < 40; i += 1) { const t = performance.now(); await (await fetch('http://localhost:4100/login', { headers: { host: 'app.tooday.test:4100' } })).text(); times.push(performance.now() - t); } times.sort((a, b) => a - b); console.log(`M|${V} /login 40번 가운데 ${times[20]!.toFixed(1)}ms`);
  console.log(`M|${V} 호스트가 같을 때 /login: ${await get('/login', { host: 'api.tooday.test:4100' })}`);
  gate.ssr = 'down'; for (const p of paths) console.log(`M|${V} BFF 503 ${p}: ${await get(p)}`);
  gate.ssr = 'hang'; const all = await Promise.all(['/login', '/projects'].map(async (p) => `${p}: ${await get(p)}`)); for (const a of all) console.log(`M|${V} BFF 멈춤 ${a}`);
  gate.ssr = 'pass';
}, 100_000);
test('브라우저', async () => {
  await signup();
  for (const mode of ['down', 'hang'] as const) for (const [path, text] of [['/login', '가입하기'], ['/projects', '']] as const) {
    await w.page.open('about:blank'); gate.ssr = mode; gate.api = mode;
    const t = performance.now(); void w.page.open(`${web}${path}`).catch(() => {});
    let first = 0; let what = '';
    for (; performance.now() - t < 3000;) { try { const s = await w.page.evaluate(`({ url: location.href, text: (document.body?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 60), spin: !!document.querySelector('[aria-label="로딩 중"]') })`); if (s.url.includes(path) && (s.text || s.spin)) { if (!first) first = performance.now() - t; what = JSON.stringify(s); } } catch {} await Bun.sleep(20); }
    console.log(`M|${V} BFF ${mode} 브라우저 ${path}: 처음 보임 ${Math.round(first)}ms, 3초 뒤 ${what}`);
    gate.ssr = 'pass'; gate.api = 'pass'; void text;
    await Bun.sleep(300);
  }
  await w.page.open(`${web}/projects`); await sees('인사이트'); console.log(`M|${V} 정상으로 돌아온 뒤 /projects 열림`);
}, 90_000);
