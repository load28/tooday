import { readdirSync, readFileSync } from 'node:fs';
export const base = 'http://localhost:3002/trpc/';
export const post = async (p: string, b: object, h: Record<string, string> = {}) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client': 'native', ...h }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error(p + r.status + (await r.text()));
  return ((await r.json()) as any).result.data;
};
const dir = new URL('../docs/tasks/', import.meta.url).pathname;
const phrases = new Set<string>();
for (const f of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) for (const line of readFileSync(dir + f, 'utf8').split('\n'))
  for (const part of line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*#>|[\]]/g, ' ').split(/[.,:;()—→]|\s-\s/)) {
    const t = part.replace(/\s+/g, ' ').trim();
    if (t.length >= 5 && t.length <= 40 && /[가-힣]{2}/.test(t)) phrases.add(t);
  }
const all = [...phrases];
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [all[i], all[j]] = [all[j]!, all[i]!]; }
export const realTitles = all;
export const repeated = ['회의 준비', '디자인 리뷰 정리', '운동', '장보기', '분기 보고서 초안 쓰기', '코드 리뷰', '치과 예약 확인'];
const hangul = () => String.fromCharCode(0xac00 + Math.floor(Math.random() * 11172));
export const randomTitle = () => Array.from({ length: 5 + Math.floor(Math.random() * 20) }, hangul).join('');
export const pg = new Bun.SQL(process.env.PG_TEST_URL!);
let made = 0;
export async function account(n: number, title: (i: number) => string, oneProject = false) {
  const email = `u${++made}-${Date.now()}@tooday.app`;
  const { accessToken, refreshToken, user } = await post('auth.signup', { email, password: 'tooday-pass-123', name: '김측정자' });
  const auth = { authorization: `Bearer ${accessToken}` };
  const ps: string[] = [];
  for (let i = 0; i < 8; i++) ps.push((await post('task.createProject', { name: realTitles[5000 + i]!.slice(0, 20), color: ['blue', 'mint', 'violet', 'amber', 'pink', 'gray'][i % 6]! }, auth)).project.id);
  const rows = Array.from({ length: n }, (_, i) => ({ id: crypto.randomUUID(), user_id: user.id, project_id: oneProject ? ps[0] : rnd() < 0.7 ? ps[Math.floor(rnd() * 8)] : null, title: title(i), date: `2026-12-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`, start_at: `${String(7 + Math.floor(rnd() * 15)).padStart(2, '0')}:${['00', '10', '15', '30', '45'][Math.floor(rnd() * 5)]}`, duration_min: [15, 30, 45, 60, 90, 120][Math.floor(rnd() * 6)], status: ['todo', 'doing', 'done'][Math.floor(rnd() * 3)], version: 1 + Math.floor(rnd() * 6), position: 'a0', sync_seq: 9 + i }));
  for (let i = 0; i < rows.length; i += 1000) await pg`insert into tasks ${pg(rows.slice(i, i + 1000))}`;
  if (n) await pg`update sync_counters set seq=${9 + n} where user_id=${user.id}`;
  return { auth, user, accessToken, refreshToken, ps, email };
}
export const at = (p: string, input?: unknown) => base + p + (input === undefined ? '' : '?input=' + encodeURIComponent(JSON.stringify(input)));
export const RANGE = { from: '2026-12-01', to: '2026-12-31' };
export const mid = (a: number[], q = 0.5) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))]!;
export const bffPid = () => Number(readFileSync('/tmp/bff.pid', 'utf8'));
export const cpuMs = () => { const f = readFileSync(`/proc/${bffPid()}/stat`, 'utf8').split(') ')[1]!.split(' '); return (Number(f[11]) + Number(f[12])) * 10; };
export const rssMb = () => Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${bffPid()}/status`, 'utf8'))![1]) / 1024);
