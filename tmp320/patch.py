import sys
CH='scripts/chrome.ts'; T='scripts/signed-in-screens.test.ts'
args=sys.argv[1:]
def sub(p,b,a):
    s=open(p).read(); assert s.count(b)>=1,(p,b); open(p,'w').write(s.replace(b,a,1))
START="  await send('Page.addScriptToEvaluateOnNewDocument'"
LOOP="    if (id !== undefined) waiting.get(id)?.(message);\n"
def net(rate,lat):
    sub(CH,START,"""  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setCPUThrottlingRate', { rate: %s });
  await send('Network.emulateNetworkConditions', { offline: false, latency: %s, downloadThroughput: -1, uploadThroughput: -1 });
"""%(rate,lat)+START)
def timeline():
    sub(CH,LOOP,LOOP+"""    const tl = ((globalThis as any).tl ??= { on: false, rows: [], urls: new Map() });
    const p = params as any;
    const short = (url: string) => url.replace(/^.*[/]trpc[/]/, '').replace(/[?].*/, '').slice(-40);
    if (method === 'Network.requestWillBeSent') { tl.urls.set(p.requestId, p.request.method + ' ' + short(p.request.url)); if (tl.on) tl.rows.push([p.timestamp, 'send', tl.urls.get(p.requestId)]); }
    if (method === 'Network.responseReceived' && tl.on) tl.rows.push([p.timestamp, p.response.status, tl.urls.get(p.requestId)]);
    if (method === 'Network.loadingFailed' && tl.on) tl.rows.push([p.timestamp, p.errorText, tl.urls.get(p.requestId)]);
    if (method === 'Page.frameNavigated' && tl.on && !p.frame.parentId) tl.rows.push([0, 'NAV', p.frame.url]);
""")
    sub(T,"      expect(await page.press('만들기', { rightAfter","      const tl = (globalThis as any).tl; tl.rows.length = 0; tl.on = true;\n      expect(await page.press('만들기', { rightAfter")
    sub(T,"      const reopened = await readWhen(","      await Bun.sleep(300); tl.on = false;\n      const t0 = tl.rows.find((r: any) => r[0])?.[0] ?? 0;\n      console.log('TL ' + tl.rows.filter((r: any) => !/[.](js|css|woff2)$/.test(String(r[2]))).slice(0, 60).map((r: any) => (r[0] ? Math.round((r[0] - t0) * 1000) + 'ms ' : '') + r[1] + ' ' + r[2]).join(' | '));\n      const reopened = await readWhen(")
def storm():
    sub(T,"REDIS_URL: process.env.REDIS_TEST_URL ?? '',","REDIS_URL: process.env.REDIS_TEST_URL ?? '',\n        BFF_RATE_LIMIT_TRPC_USER: '1000000',\n        BFF_READS_PER_USER: '8',")
    sub(T,"      await page.type('title', '앞사람이 쓴 업무');\n","""      const post = (procedure: string, body: object, cookie = '') =>
        fetch(`http://localhost:${new URL(api).port}/trpc/${procedure}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: web, cookie }, body: JSON.stringify(body) });
      const loggedIn = await post('auth.login', account);
      expect(loggedIn.status).toBe(200);
      const cookie = loggedIn.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');
      let storming = true;
      let made = 0;
      const statuses = new Set<number>();
      const writers = Array.from({ length: 3 }, async () => {
        while (storming) {
          const { status } = await post('task.create', { title: 'x', projectId: null, date: '2026-12-24', startAt: '09:00', durationMin: 30 }, cookie);
          statuses.add(status); made += 1;
        }
      });
      await Bun.sleep(1000);
      await page.type('title', '앞사람이 쓴 업무');
""")
    sub(T,"      expect(reopened.seen.join()).not.toContain('만들기');","      storming = false; await Promise.all(writers); console.log('STORM', made, [...statuses].join());\n      expect(reopened.seen.join()).not.toContain('만들기');")
def hold(where):
    sub(CH,LOOP,LOOP+"""    if (method === 'Fetch.requestPaused') {
      const { requestId, request } = params as any;
      if ((globalThis as any).hold && /[.]js([?]|$)/.test(request.url)) held.push(requestId);
      else void send('Fetch.continueRequest', { requestId }).catch(() => {});
    }
""")
    sub(CH,"  const waiting = new Map","  const held: string[] = [];\n  const waiting = new Map")
    sub(CH,START,"  await send('Network.enable');\n  await send('Network.setCacheDisabled', { cacheDisabled: true });\n  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });\n"+START)
    sub(CH,"  return {\n    evaluate,","  return {\n    async release() {\n      (globalThis as any).hold = false;\n      console.log('HELD', held.length);\n      for (const requestId of held.splice(0)) await send('Fetch.continueRequest', { requestId });\n    },\n    evaluate,")
    H="      (globalThis as any).hold = serverSeesCookies;\n"
    A="      await openAndRead('/projects', '인사이트');\n      expect(await callApi('auth.logoutAll', {})).toBe(200);\n"
    sub(T,A,H+A+"      await page.release(); await Bun.sleep(2000);\n      console.log('FRONT', JSON.stringify((await page.read()).path));\n")
    B="      await openAndRead('/settings', account.email);\n      expect(await callApi('auth.logout', {})).toBe(200);\n"
    sub(T,B,H+B+("      await page.release(); await Bun.sleep(2000);\n" if where=='before' else ''))
    if where=='after':
        sub(T,"        window.dispatchEvent(new Event('visibilitychange'));\n      }`);\n","        window.dispatchEvent(new Event('visibilitychange'));\n      }`);\n      await page.release();\n")
def settled():
    for c in ("      expect(await callApi('auth.logoutAll', {})).toBe(200);\n","      expect(await callApi('auth.logout', {})).toBe(200);\n"):
        sub(T,c,"      await Bun.sleep(2000);\n"+c+"      await Bun.sleep(2000);\n")
INIT='apps/bff/src/trpc/init.ts'; TR='apps/web/src/app/trpc.ts'
M={
'writesaccepted':lambda:sub(INIT,"  if (accountChanged) throw","  if (accountChanged && type === 'query') throw"),
'readsaccepted':lambda:sub(INIT,"  if (accountChanged) throw","  if (accountChanged && type === 'mutation') throw"),
'noclick':lambda:sub(CH,"          button.click();\n",""),
'usercheck':lambda:sub(TR,"['refresh', 'login', 'signup']","['refresh', 'login', 'signup', 'getCurrentUser']"),
'bffaccept':lambda:sub(INIT,"  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n",""),
'timeline':timeline,'storm':storm,'settled':settled,
'holdbefore':lambda:hold('before'),'holdafter':lambda:hold('after'),
}
for a in args:
    if a.startswith('net'): net(*a[3:].split(','))
    else: M[a]()
