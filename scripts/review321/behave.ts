// 옛·새 배럴의 스키마에 같은 입력을 넣어 받는지, 결과 값, 오류(종류·위치·문구)를 견준다.
import * as v from 'valibot';
const [oldPath, newPath, label] = process.argv.slice(2) as [string, string, string];
const O = (await import(oldPath)) as Record<string, any>;
const N = (await import(newPath)) as Record<string, any>;
let s = 20261224;
const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const id = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
const strings = [id, id.toLowerCase(), 'nope', '', ' ', ' a ', 'a\u0000b', 'a@b.co', '2026-01-01', '2026-03-03', '2026-03-04', '2026-03-05', '2025-12-31', '2026-02-30', '09:00', '24:00', '9:00', 'blue', 'todo', 'x'.repeat(8), 'x'.repeat(7), ...[42, 43, 50, 51, 128, 129, 200, 201, 254, 255, 256, 257, 1024, 1025].map((n) => 'x'.repeat(n))];
const numbers = [-1, 0, 0.5, 1, 1.5, 6, 7, 8, 28, 1000, 1001, 1440, 1441, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity];
const junk = [null, undefined, true, 'x', 3, [], {}];
// 스키마 구조를 따라가며 대체로 맞는 입력을 만들고 가끔 어긋나게 한다
function gen(x: any, noise: number): unknown {
  if (rnd() < noise) return pick(junk);
  if (x.pipe) {
    const base = x.pipe[0];
    if (base.type === 'string' || base.type === 'number') {
      const pool: unknown[] = base.type === 'string' ? strings : numbers;
      const good = pool.filter((c) => v.safeParse(x, c).success);
      return rnd() < 0.85 && good.length ? pick(good) : pick(pool);
    }
    return gen(base, noise);
  }
  switch (x.type) {
    case 'string': return pick(strings);
    case 'number': return pick(numbers);
    case 'boolean': return rnd() < 0.5;
    case 'literal': return rnd() < 0.97 ? x.literal : pick(junk);
    case 'picklist': return rnd() < 0.95 ? pick(x.options) : pick(strings);
    case 'nullable': return rnd() < 0.3 ? null : gen(x.wrapped, noise);
    case 'optional': return rnd() < 0.4 ? undefined : gen(x.wrapped, noise);
    case 'array': return Array.from({ length: Math.floor(rnd() * 3) }, () => gen(x.item, noise));
    case 'variant': return gen(pick(x.options), noise);
    case 'object': {
      const o: Record<string, unknown> = {};
      for (const [k, e] of Object.entries(x.entries)) if (rnd() > noise) { const g = gen(e, noise); if (g !== undefined || rnd() < 0.5) o[k] = g; }
      if (rnd() < 0.1) o.extra = 1;
      return o;
    }
    default: throw new Error(`모르는 종류 ${x.type}`);
  }
}
const show = (x: unknown) => Bun.inspect(x, { depth: 20 });
const run = (x: any, input: unknown) => { const r = v.safeParse(x, input) as any; return show([r.success, r.output, r.issues?.map((i: any) => [i.kind, i.type, i.expected, i.received, i.message, i.path?.map((p: any) => p.key)])]); };
const report: Record<string, unknown>[] = [];
let schemas = 0, inputs = 0, bad = 0, others = 0;
for (const [name, n] of Object.entries(N)) {
  const o = O[name];
  if (n?.kind !== 'schema') { // 상수와 함수
    others += 1;
    if (show(o) !== show(n) || String(o) !== String(n)) { bad += 1; console.log('다름', name, show(o), show(n)); }
    if (name === 'isEntityId') for (const c of [...strings, ...junk, ...numbers]) if (o(c) !== n(c)) { bad += 1; console.log('다름', name, c); }
    continue;
  }
  schemas += 1; let yes = 0, no = 0, diff = 0;
  for (let i = 0; i < 4000; i++) {
    const input = gen(i % 2 ? n : o, pick([0, 0, 0.03, 0.15]));
    const [a, b] = [run(o, input), run(n, input)];
    if (a !== b) { diff += 1; if (diff === 1) console.log('다름', name, show(input).slice(0, 300), '\n 옛', a.slice(0, 300), '\n 새', b.slice(0, 300)); }
    if (a.startsWith('[\n  true') || a.startsWith('[ true')) yes += 1; else no += 1;
    inputs += 1;
  }
  bad += diff ? 1 : 0; report.push({ name, yes, no, diff });
}
if (label === 'final') console.log(report.map((r) => `${r.name} 받음 ${r.yes} 거절 ${r.no}${r.diff ? ` 다름 ${r.diff}` : ''}`).join('\n'));
console.log(`## [${label}] 스키마 ${schemas} 그 밖 ${others} 입력 ${inputs} 다른 이름 ${bad}; 새로 생긴 이름 ${Object.keys(N).filter((k) => !(k in O)).length}`);
