import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PROBE = `(() => { const seen = []; window.__seen = seen; const note = () => { const t = (document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 40) || (document.querySelector('output') ? '(돌아가는 표시)' : ''); if (t && seen.at(-1)?.t !== t) seen.push({ t, at: Math.round(performance.now()), path: location.pathname }); requestAnimationFrame(note); }; note(); })()`;
export async function openChrome(insecure: string[]) {
  const port = 9300 + Math.floor(Math.random() * 500);
  const child = Bun.spawn(['google-chrome', '--headless=new', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(`${tmpdir()}/chrome-`)}`,
    '--host-resolver-rules=MAP *.tooday.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${insecure.join(',')}`, 'about:blank'], { stdout: 'ignore', stderr: 'ignore' });
  const json = async (path: string, method = 'GET') => (await fetch(`http://127.0.0.1:${port}/json${path}`, { method })).json() as any;
  for (let i = 0; i < 80; i++) { if (await json('').then((l) => l.length, () => 0)) break; await sleep(200); }
  async function tab() {
    const target = await json('/new?about:blank', 'PUT');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0; const waits = new Map<number, (v: any) => void>(); const requests: string[] = []; const problems: string[] = [];
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(String(data));
      if (m.id) { waits.get(m.id)?.(m.result ?? m.error); waits.delete(m.id); }
      const p = m.params;
      if (m.method === 'Network.responseReceived' && (p.type === 'Document' || /\/trpc\/|\/sync\//.test(p.response.url)) && p.response.status !== 204) requests.push(`${p.response.status} ${p.type === 'Document' ? 'DOC' : ''}${new URL(p.response.url).pathname.replace('/trpc/', '')}`);
      if (m.method === 'Runtime.exceptionThrown') problems.push(p.exceptionDetails.exception?.description?.slice(0, 200) ?? p.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') problems.push(p.args.map((a: any) => a.value ?? a.description).join(' ').slice(0, 200));
    };
    const cdp = (method: string, params = {}): Promise<any> => new Promise((r) => { waits.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const run = async (expression: string) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); return r.result?.value ?? r.exceptionDetails?.exception?.description; };
    for (const d of ['Network', 'Page', 'Runtime']) await cdp(`${d}.enable`);
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
    return {
      cdp, run, requests, problems,
      async go(url: string, settleMs = 1200) {
        requests.length = 0; problems.length = 0;
        await cdp('Page.navigate', { url });
        let quiet = 0, count = -1;
        for (let i = 0; i < 400 && quiet * 100 < settleMs; i++) { await sleep(100); if (requests.length === count) quiet++; else { quiet = 0; count = requests.length; } }
      },
      seen: async () => (await run('window.__seen')) as { t: string; at: number; path: string }[],
      shut: () => json(`/close/${target.id}`).catch(() => {}),
      path: () => run('location.pathname + location.search'),
      latency: (ms: number) => cdp('Network.emulateNetworkConditions', { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }),
      call: (api: string, procedure: string, body: unknown) => run(`fetch(${JSON.stringify(`${api}/trpc/${procedure}`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`),
    };
  }
  return { tab, close: () => child.kill() };
}
