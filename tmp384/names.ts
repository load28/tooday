import { startChrome } from '../scripts/chrome.ts';
const inner = (i: number, ids = false) => `<div class="r"><span></span><div><span ${ids ? `id="t${i}"` : ''}>업무 ${i}</span></div><div><span ${ids ? `id="s${i}"` : ''}>09:00</span></div></div>`;
const cv = 'content-visibility:auto;contain-intrinsic-block-size:auto 48px';
const row: Record<string, (i: number) => string> = {
  '없음': (i) => `<button class="b">${inner(i)}</button>`,
  '단추에': (i) => `<button class="b" style="${cv}">${inner(i)}</button>`,
  '감싼 div에': (i) => `<div style="${cv}"><button class="b">${inner(i)}</button></div>`,
  '단추 안 div에': (i) => `<button class="b"><div style="${cv}">${inner(i)}</div></button>`,
  '단추에+labelledby': (i) => `<button class="b" style="${cv}" aria-labelledby="t${i} s${i}">${inner(i, true)}</button>`,
  '단추에+aria-label': (i) => `<button class="b" style="${cv}" aria-label="업무 ${i} 09:00">${inner(i)}</button>`,
  'li에(ul)': (i) => `<li style="${cv}"><button class="b">${inner(i)}</button></li>`,
};
const keys = Object.keys(row);
const server = Bun.serve({ port: 0, fetch: (q) => { const k = keys[Number(new URL(q.url).searchParams.get('k'))]!; return new Response(`<!doctype html><meta charset=utf8><style>.b{display:block;width:100%;height:48px;overflow:hidden;padding:0}.r{display:flex;height:48px}</style><main>${Array.from({ length: 1000 }, (_, i) => row[k]!(i)).join('')}</main>`, { headers: { 'content-type': 'text/html' } }); } });
const web = `http://localhost:${server.port}`;
const chrome = startChrome({ origins: [web], hostsOnThisMachine: '*.x.test' });
const page: any = await chrome.openPage();
for (const [k, key] of keys.entries()) for (const mode of ['처음', '켠 뒤']) {
  await page.open(`${web}/?k=${k}`); await Bun.sleep(500);
  if (mode === '켠 뒤') { await page.send('Accessibility.enable'); await Bun.sleep(300); }
  const { nodes } = await page.send('Accessibility.getFullAXTree');
  const b = nodes.filter((n: any) => n.role?.value === 'button');
  const right = b.filter((n: any) => /^업무 \d+ 09:00$/.test(n.name?.value ?? ''));
  const texts = nodes.filter((n: any) => n.role?.value === 'StaticText').length;
  const { result }: any = await page.send('Runtime.evaluate', { expression: `document.querySelectorAll('button')[900]` });
  const part = await page.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
  console.log(`NAME ${key} (${mode}): 단추 ${b.length} 바른 이름 ${right.length} StaticText ${texts} 끝 이름 ${JSON.stringify(b.at(-1)?.name?.value)} 부분트리 900 ${JSON.stringify(part.nodes[0]?.name?.value)}`);
}
await chrome.close(); server.stop();
