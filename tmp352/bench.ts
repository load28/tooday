import { startChrome, waitFor } from './chrome.ts';
const out: Record<string, string> = {};
for (const k of ['motion', 'press']) {
  const r = await Bun.build({ entrypoints: [`apps/web/src/tmp352-${k}.tsx`], minify: true, target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
  if (!r.success) throw new Error(r.logs.join('\n'));
  out[k] = await r.outputs[0]!.text();
  console.log(k, out[k]!.length);
}
const server = Bun.serve({ port: 0, fetch: (q) => { const k = new URL(q.url).pathname.slice(1); return k.endsWith('.js') ? new Response(out[k.slice(0, -3)], { headers: { 'content-type': 'text/javascript' } }) : new Response(`<!doctype html><body><script type=module src=/${k}.js></script>`, { headers: { 'content-type': 'text/html' } }); } });
const chrome = startChrome({ origins: [], hostsOnThisMachine: 'nothing.test' });
const page = (await chrome.openPage()) as any;
const got: Record<string, number[][]> = {};
for (const n of [20, 500]) for (let i = 0; i < 24; i++) for (const k of i % 2 ? ['motion', 'press'] : ['press', 'motion']) {
  await page.open(`http://localhost:${server.port}/${k}`);
  await waitFor(async () => { if (!(await page.evaluate('!!window.bench'))) throw new Error('no'); });
  const runs = [] as number[][]; for (let j = 0; j < 4; j++) runs.push(await page.evaluate(`bench(${n})`));
  (got[`${n}개 첫 번 ${k}`] ??= []).push(runs[0]!); (got[`${n}개 뒤 ${k}`] ??= []).push(...runs.slice(1));
}
const med = (x: number[]) => x.sort((a, b) => a - b)[x.length >> 1]!.toFixed(2);
for (const [k, r] of Object.entries(got)) console.log(`## ${k} n=${r.length} 처음 그림 ${med(r.map((x) => x[0]!))}ms 다시 그림 ${med(r.map((x) => x[1]!))}ms 걷음 ${med(r.map((x) => x[2]!))}ms`);
await chrome.close(); process.exit(0);
