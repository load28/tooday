const [which, scale = '100'] = process.argv.slice(2);
const row = (k: string, i: number) => `<button ${k.includes('name') ? `aria-label="업무 ${i} 09:00"` : ''} class="b ${k.includes('cv') ? 'cv' : ''} ${k.includes('lh') ? 'lh' : ''}"><div class="r"><div><span class="t">업무 ${i}</span></div><div><span class="s">09:00</span></div></div></button>`;
const css = `html,body{margin:0;-webkit-text-size-adjust:100%}main{height:600px;overflow-y:auto;display:flex;flex-direction:column;gap:8px}.b{appearance:none;border:0;padding:0;width:100%;overflow:hidden;text-align:left;flex-shrink:0;box-sizing:border-box}.r{display:flex;gap:12px;align-items:center;padding:12px 16px;min-height:48px;box-sizing:border-box}.r>div:first-child{flex:1;display:flex;flex-direction:column}.t{font-size:14px;line-height:22px}.s{font-size:13px;line-height:18px}.cv{content-visibility:auto;contain-intrinsic-block-size:auto 48px}.lh{line-height:22px;contain-intrinsic-block-size:auto max(48px, calc(1lh + 24px))}`;
const server = Bun.serve({ port: 0, fetch: (q) => { const k = new URL(q.url).searchParams.get('k') ?? ''; return new Response(`<!doctype html><meta charset=utf8><style>${css}</style><main>${Array.from({ length: 1000 }, (_, i) => row(k, i)).join('')}</main>`, { headers: { 'content-type': 'text/html' } }); } });
const port = 4555;
const driver = Bun.spawn(which === 'firefox' ? ['geckodriver', '--allow-system-access', '--port', String(port)] : ['safaridriver', '-p', String(port)], { stdout: 'ignore', stderr: 'ignore' });
const call = async (method: string, path: string, body?: object) => { const r = await fetch(`http://localhost:${port}${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } }); const { value } = (await r.json()) as any; if (value?.error) throw new Error(`${path} ${value.error}: ${value.message}`); return value; };
for (let i = 0; i < 100; i++) { try { await call('GET', '/status'); break; } catch { await Bun.sleep(100); } }
const always = which === 'firefox' ? { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless', '-remote-allow-system-access'], prefs: { 'browser.zoom.full': false } } } : { browserName: 'safari' };
const { sessionId, capabilities } = await call('POST', '/session', { capabilities: { alwaysMatch: always } });
const P = `/session/${sessionId}`;
const run = (script: string) => call('POST', `${P}/execute/sync`, { script: `return ${script}`, args: [] });
console.log(`WD ${which} ${capabilities.browserVersion} 글자 ${scale}%`);
try {
  for (const k of ['main', 'cv', 'cv-name', 'cv-lh-name']) {
    await call('POST', `${P}/url`, { url: `http://localhost:${server.port}/?k=${k}` }); await Bun.sleep(700);
    if (which === 'firefox' && scale !== '100') { await call('POST', `${P}/moz/context`, { context: 'chrome' }); console.log('WD 글자 확대', await run(`(() => { const w = Services.wm.getMostRecentWindow('navigator:browser'); w.gBrowser.selectedBrowser.textZoom = ${Number(scale) / 100}; return [w.gBrowser.selectedBrowser.textZoom, w.gBrowser.selectedBrowser.fullZoom]; })()`)); await call('POST', `${P}/moz/context`, { context: 'content' }); await Bun.sleep(500); }
    const info = await run(`(() => { const b = [...document.querySelectorAll('button')]; return JSON.stringify({ 줄: [...new Set(b.map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10))], 전체: document.querySelector('main').scrollHeight, 그린줄: b.filter((e) => e.firstElementChild.checkVisibility({ contentVisibilityAuto: true })).length }); })()`);
    const label = async (n: number) => { const el = await call('POST', `${P}/element`, { using: 'css selector', value: `button:nth-of-type(${n})` }); return call('GET', `${P}/element/${Object.values(el)[0]}/computedlabel`).catch((e) => String(e).slice(0, 80)); };
    const labels = [await label(1), await label(901)];
    const found = await run(`(() => { const f = window.find('업무 777'); return JSON.stringify([f, document.querySelector('main').scrollTop > 0]); })()`);
    console.log(`WD ${k}: ${info} 이름 ${JSON.stringify(labels)} 찾기[찾음,그리로 감] ${found}`);
  }
} finally { await call('DELETE', P).catch(() => {}); driver.kill(); server.stop(); }
process.exit(0);
