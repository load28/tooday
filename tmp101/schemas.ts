import * as now from '../packages/shared/src/index';
const old = await import('../packages/shared/old/index');
const seen = new Map<unknown, number>();
function show(x: unknown, depth = 0): unknown {
  if (typeof x === 'function') return `fn ${x.name} ${x.toString()}`;
  if (x instanceof RegExp) return String(x);
  if (x instanceof Set) return [...x];
  if (x === null || typeof x !== 'object') return typeof x === 'bigint' ? String(x) : x;
  if (depth > 40) return '…';
  if (Array.isArray(x)) return x.map((y) => show(y, depth + 1));
  return Object.fromEntries(Object.entries(x).filter(([k]) => k !== '~standard').map(([k, y]) => [k, show(y, depth + 1)]));
}
let same = 0;
for (const [name, value] of Object.entries(old)) {
  if (!(name in now)) { console.log('## 빠짐', name); continue; }
  const [a, b] = [JSON.stringify(show(value)), JSON.stringify(show((now as Record<string, unknown>)[name]))];
  if (a === b) same += 1; else console.log('## 다름', name, a.slice(0, 300), b.slice(0, 300));
}
for (const name of Object.keys(now)) if (!(name in old)) console.log('## 늘어남', name);
console.log('## 같음', same, '값 수', Object.keys(old).length, '→', Object.keys(now).length);
