import { startChrome } from './chrome.ts';
const chrome = startChrome({ origins: [], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
for (const depth of [0, 50]) for (const how of ['abort()', 'abort(0)', 'removeEventListener']) {
  const ms = await page.evaluate(`(() => { const N = 1000, runs = []; for (let r = 0; r < 7; r++) { const all = Array.from({ length: N }, () => { const b = document.createElement('button'); document.body.append(b); const c = new AbortController(); const f = () => {}; for (const t of ['pointerdown', 'focus']) b.addEventListener(t, f, ${how === 'removeEventListener' ? '{passive:true}' : '{passive:true,signal:c.signal}'}); return { b, c, f }; });
    const go = (d, x) => d ? go(d - 1, x) : (${how === 'removeEventListener' ? "x.b.removeEventListener('pointerdown', x.f), x.b.removeEventListener('focus', x.f)" : `x.c.${how}`}); const t = performance.now(); for (const x of all) go(${depth}, x); runs.push(performance.now() - t); for (const x of all) x.b.remove(); } return runs.sort((a, b) => a - b)[3]; })()`);
  console.log(`BENCH abort 깊이 ${depth} ${how}: 1,000개 ${Number(ms).toFixed(1)}ms`);
}
await chrome.close(); process.exit(0);
