import { connect } from 'node:net';
import { join } from 'node:path';
import { startChrome, waitFor } from '../scripts/chrome.ts';

const repo = join(import.meta.dir, '..');
const say = (...parts: unknown[]) => console.log(['R', ...parts].join('|'));
const BFF = 3002;
const COUNTER = 3900;
const DIFF_API = `http://api.tooday.test:${BFF}`;
const SAME_API = `http://localhost:${BFF}`;
const roots = { main: join(repo, '..', 'base'), pr: repo };
const dead = 'http://localhost:1';
let asked = 0;
let mode: 'pass' | '503' = 'pass';
Bun.serve({
  port: COUNTER,
  idleTimeout: 60,
  fetch(req) {
    asked += 1;
    if (mode === '503') return new Response('{}', { status: 503 });
    const url = new URL(req.url);
    return fetch(`http://localhost:${BFF}${url.pathname}${url.search}`, { headers: req.headers });
  },
});
const children: Bun.Subprocess[] = [];
const run = (command: string[], cwd: string, env: Record<string, string>) => {
  const child = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'ignore', stderr: 'ignore' });
  children.push(child);
  return child;
};
const web = (root: string, port: number, env: Record<string, string>) => {
  run(['node', '.output/server/index.mjs'], join(root, 'apps/web'), { PORT: String(port), ...env });
  return waitFor(async () => {
    if (!(await fetch(`http://localhost:${port}/robots.txt`)).ok) throw new Error('x');
  });
};
const P = { mainDiff: 4001, prDiff: 4002, mainSame: 4003, prSame: 4004 };
const origins = Object.values(P).flatMap((port) => [`http://localhost:${port}`, `http://app.tooday.test:${port}`]);
const bff = run(['bun', '--no-env-file', 'src/index.ts'], join(repo, 'apps/bff'), {
  DATABASE_URL: process.env.PG_TEST_URL ?? '',
  REDIS_URL: process.env.REDIS_TEST_URL ?? '',
  BFF_PORT: String(BFF),
  BFF_ALLOWED_ORIGINS: origins.join(','),
});
await waitFor(async () => {
  if (!(await fetch(`${SAME_API}/ready`)).ok) throw new Error('x');
});
const inner = { BFF_INTERNAL_URL: `http://localhost:${COUNTER}` };
await web(roots.main, P.mainDiff, { BFF_PUBLIC_URL: DIFF_API, ...inner });
await web(roots.pr, P.prDiff, { BFF_PUBLIC_URL: DIFF_API, ...inner });
await web(roots.main, P.mainSame, { BFF_PUBLIC_URL: SAME_API, ...inner });
await web(roots.pr, P.prSame, { BFF_PUBLIC_URL: SAME_API, ...inner });

const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: 'SECRETNAME' };
const signup = await fetch(`${SAME_API}/trpc/auth.signup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: `http://localhost:${P.prSame}` },
  body: JSON.stringify(account),
});
const pairs = signup.headers.getSetCookie();
say('가입', signup.status, pairs.map((c) => c.replace(/=[^;]*/, '=…')).join(' / '));
const value = (name: string) => pairs.find((c) => c.startsWith(name))?.split(';')[0] ?? '';
const states: Record<string, string> = {
  없음: '',
  로그인: `${value('tooday_access')}; ${value('tooday_refresh')}`,
  만료: value('tooday_refresh'),
  망가짐: 'tooday_access=broken',
};
const paths = ['/login', '/signup', '/', '/today', '/projects', '/settings', '/insights', '/tasks/nope', '/no-such-page'];

function raw(port: number, lines: string[]): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    let all = '';
    socket.setTimeout(40_000, () => socket.destroy());
    socket.on('data', (d) => {
      all += d;
    });
    socket.on('close', () => resolve(all));
    socket.on('error', () => resolve(all));
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  });
}
const get = async (port: number, path: string, host: string, cookie: string) => {
  const answer = await raw(port, [`GET ${path} HTTP/1.1`, `Host: ${host}`, 'Connection: close', ...(cookie ? [`Cookie: ${cookie}`] : [])]);
  const cut = answer.indexOf('\r\n\r\n');
  const head = answer.slice(0, cut);
  const nonce = /nonce-([^']+)'/.exec(head)?.[1] ?? 'NONE';
  const clean = (s: string) =>
    s
      .replaceAll(nonce, 'NONCE')
      .replace(/^date:.*$/gim, '')
      .replace(/\r\n[0-9a-f]+\r\n/g, '')
      .replace(/^[0-9a-f]+\r\n/, '')
      .replace(/\b17\d{11}\b/g, 'TIME')
      .replace(/\/assets\/[\w.-]+/g, '/assets/F');
  return {
    status: head.split(' ')[1],
    location: /^location: (.*)$/im.exec(head)?.[1]?.trim() ?? '',
    head: clean(head),
    body: clean(answer.slice(cut + 4)),
    leak: answer.includes('SECRETNAME') || answer.includes(account.email),
  };
};

for (const [kind, host] of [
  ['다름', 'app.tooday.test'],
  ['같음', 'localhost'],
] as const) {
  const [a, b] = kind === '다름' ? [P.mainDiff, P.prDiff] : [P.mainSame, P.prSame];
  for (const [state, cookie] of Object.entries(states)) {
    const sent = kind === '다름' ? 'AWSALB=abc; AWSALBCORS=abc' : cookie;
    const row: string[] = [];
    for (const path of paths) {
      asked = 0;
      const m = await get(a, path, `${host}:${a}`, sent);
      const askedMain = asked;
      asked = 0;
      const p = await get(b, path, `${host}:${b}`, sent);
      const same = m.body === p.body && m.head.replaceAll(String(a), 'P') === p.head.replaceAll(String(b), 'P');
      row.push(`${path} ${m.status}→${p.status} ${p.location} 문서${same ? '같음' : `다름(${m.body.length}/${p.body.length})`} 질문${askedMain}→${asked} 이름${m.leak}/${p.leak}`);
      if (!same) {
        const i = [...p.body].findIndex((c, at) => c !== m.body[at]);
        say('차이', path, m.body.slice(i - 40, i + 80).replaceAll('\n', ' '), '<>', p.body.slice(i - 40, i + 80).replaceAll('\n', ' '));
      }
    }
    say('문서', kind, state, row.join(' ; '));
    if (kind === '다름') break;
  }
}

const probes: [string, string[]][] = [
  ['Host 다름', ['GET /login HTTP/1.1', 'Host: app.tooday.test', 'Connection: close']],
  ['Host 같음(대문자)', ['GET /login HTTP/1.1', 'Host: API.TOODAY.TEST', 'Connection: close']],
  ['Host 같음(다른 포트)', ['GET /login HTTP/1.1', 'Host: api.tooday.test:9999', 'Connection: close']],
  ['Host 끝에 점', ['GET /login HTTP/1.1', 'Host: api.tooday.test.', 'Connection: close']],
  ['Host 빈 값', ['GET /login HTTP/1.1', 'Host: ', 'Connection: close']],
  ['Host 없음(1.0)', ['GET /login HTTP/1.0']],
  ['Host 두 개', ['GET /login HTTP/1.1', 'Host: app.tooday.test', 'Host: api.tooday.test', 'Connection: close']],
  ['Host 주소 아님', ['GET /login HTTP/1.1', 'Host: a b', 'Connection: close']],
  ['Host 포트 이상', ['GET /login HTTP/1.1', 'Host: api.tooday.test:abc', 'Connection: close']],
  ['X-Forwarded-Host만 같음', ['GET /login HTTP/1.1', 'Host: app.tooday.test', 'X-Forwarded-Host: api.tooday.test', 'Connection: close']],
  ['Host는 같고 XFH 다름', ['GET /login HTTP/1.1', 'Host: api.tooday.test', 'X-Forwarded-Host: app.tooday.test', 'Connection: close']],
  ['요청 줄에 주소', ['GET http://api.tooday.test/login HTTP/1.1', 'Host: app.tooday.test', 'Connection: close']],
  ['IPv6', ['GET /login HTTP/1.1', 'Host: [::1]:3000', 'Connection: close']],
];
for (const [name, lines] of probes) {
  const out: string[] = [];
  for (const port of [P.mainDiff, P.prDiff]) {
    asked = 0;
    const answer = await raw(port, lines);
    out.push(`${answer.split(' ')[1] ?? '끊김'} 질문${asked}`);
  }
  say('Host', name, `main ${out[0]}`, `pr ${out[1]}`);
}
let port = 4100;
for (const [name, env] of [
  ['scheme 없음', { BFF_PUBLIC_URL: 'api.tooday.test:3002' }],
  ['빈 값', { BFF_PUBLIC_URL: '' }],
  ['안 줌', {}],
  ['대문자와 끝 /', { BFF_PUBLIC_URL: 'http://API.tooday.test:3002/' }],
  ['경로 있음', { BFF_PUBLIC_URL: 'https://api.tooday.test/base' }],
  ['주소 아님', { BFF_PUBLIC_URL: 'http://' }],
] as const) {
  port += 1;
  await web(roots.pr, port, { ...env, ...inner });
  const out: string[] = [];
  for (const host of ['app.tooday.test', 'api.tooday.test', 'localhost:3000']) {
    asked = 0;
    const { status } = await get(port, '/login', host, '');
    out.push(`${host} ${status} 질문${asked}`);
  }
  say('공개주소', name, out.join(' ; '));
}

const chrome = startChrome({ origins: [...origins, DIFF_API, SAME_API], hostsOnThisMachine: '*.tooday.test' });
const page = await chrome.openPage();
const appOf = (p: number) => `http://app.tooday.test:${p}`;
const until = async (text: string, limit: number) => {
  const from = performance.now();
  await waitFor(async () => {
    const { text: now } = await page.read();
    if (!now.includes(text)) throw new Error(`"${text}" 없음: ${now.slice(0, 80)}`);
  }, limit);
  return performance.now() - from;
};
await page.open(`${appOf(P.prDiff)}/login`);
await until('가입하기', 20_000);
const login = await page.evaluate(`fetch('${DIFF_API}/trpc/auth.login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ email: account.email, password: account.password })}) }).then(({ status }) => status)`);
say('Chrome 로그인', login, '웹 쿠키', JSON.stringify(await page.cookieNames(appOf(P.prDiff))), 'API 쿠키', JSON.stringify(await page.cookieNames(DIFF_API)));

const curlLike = async (label: string, p: number, host: string) => {
  const rows = await Promise.all(
    ['/login', '/signup', '/projects'].map(async (path) => {
      const from = performance.now();
      const { status, body } = await get(p, path, host, '');
      return `${path} ${status} ${Math.round(performance.now() - from)}ms 폼=${body.includes('name="password"')} 확인중=${body.includes('aria-label="로딩 중"')}`;
    }),
  );
  say('문서', label, rows.join(' ; '));
};
mode = '503';
await curlLike('503 main 다름', P.mainDiff, 'app.tooday.test');
await curlLike('503 pr 다름', P.prDiff, 'app.tooday.test');
await curlLike('503 pr 같음', P.prSame, 'localhost');
mode = 'pass';

process.kill(bff.pid, 'SIGSTOP');
say('BFF를 SIGSTOP으로 멈춤');
await Promise.all([
  curlLike('멈춤 main 다름', P.mainDiff, 'app.tooday.test'),
  curlLike('멈춤 pr 다름', P.prDiff, 'app.tooday.test'),
  curlLike('멈춤 pr 같음', P.prSame, 'localhost'),
]);
for (const [name, p] of [
  ['pr', P.prDiff],
  ['main', P.mainDiff],
] as const) {
  await page.open('about:blank');
  const from = performance.now();
  await page.open(`${appOf(p)}/login`).catch(async () => page.open(`${appOf(p)}/login`));
  const what = await Promise.race([
    until('가입하기', 45_000).then(() => '로그인 폼'),
    until('Something went wrong', 45_000).then(() => '오류 화면'),
  ]);
  say('Chrome 멈춤 /login', name, what, `${Math.round(performance.now() - from)}ms`);
  if (name === 'pr') {
    await page.type('email', 'x@tooday.app');
    say('Chrome 멈춤 /login', name, '글자 칸이 입력을 받음');
  }
}
await page.open('about:blank');
await page.open(`${appOf(P.prDiff)}/projects`);
await Bun.sleep(3_000);
const spinning = await page.evaluate(`document.querySelector('[aria-label="로딩 중"]') !== null`);
const { path, text, seen } = await page.read();
say('Chrome 멈춤 /projects pr 3초', path, `확인중=${spinning}`, JSON.stringify(text), JSON.stringify(seen));
process.kill(bff.pid, 'SIGCONT');
const back = await until('아직 프로젝트가 없어요', 20_000).then((ms) => `${Math.round(ms)}ms 뒤 프로젝트 화면`, (e) => String(e));
say('Chrome 이어 돌린 뒤 같은 문서', back, JSON.stringify((await page.read()).seen.map((s) => s.slice(0, 30))));

bff.kill('SIGKILL');
await bff.exited;
await curlLike('죽음 pr 다름', P.prDiff, 'app.tooday.test');
await curlLike('죽음 main 다름', P.mainDiff, 'app.tooday.test');
await chrome.close();
for (const child of children) child.kill('SIGKILL');
process.exit(0);
