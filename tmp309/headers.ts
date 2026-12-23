const jar = await fetch('http://localhost:3002/trpc/auth.signup', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: `h${Date.now()}@tooday.app`, name: '가', password: crypto.randomUUID() }) });
const cookie = jar.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
console.log('가입', jar.status, jar.headers.getSetCookie().map((c) => c.split('=')[0]).join(','));
for (const [who, c] of [['손님', ''], ['로그인', cookie], ['틀린 쿠키', 'tooday_access=x; tooday_refresh=y']] as const) for (const path of ['/', '/projects', '/today', '/projects/bad-id', '/nope', '/login', '/signup']) {
  const r = await fetch(`http://localhost:3000${path}`, { redirect: 'manual', headers: c ? { cookie: c, accept: 'text/html' } : { accept: 'text/html' } });
  const body = await r.text(); const nonce = r.headers.get('content-security-policy')?.match(/nonce-([^']+)/)?.[1];
  const inline = [...body.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)].map((m) => m[1] ?? '');
  const h = [...r.headers].filter(([k]) => !['date', 'content-length'].includes(k)).map(([k, v]) => `${k}=${v.replace(/nonce-[^']+/g, 'nonce-X')}`).sort().join('; ');
  console.log(`${who} ${path} ${r.status} loc=${r.headers.get('location')} 표시=${body.includes('aria-label="로딩 중"')} 이메일=${body.includes('@tooday.app')} nonce ${inline.filter((a) => nonce && a.includes(nonce)).length}/${inline.length} h=${Bun.hash(h).toString(36)} cc=${r.headers.get('cache-control')} vary=${r.headers.get('vary')}`);
}
