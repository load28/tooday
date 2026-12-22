import { readFileSync } from 'node:fs';

const part = process.argv[2];
const read = (variant) => new Map(JSON.parse(readFileSync(`${process.env.RUNNER_TEMP}/pages-${part}-${variant}.json`, 'utf8')).map(({ key, ...page }) => [key, page]));
const base = read('base');
const head = read('head');
const differing = { missing: 0, status: 0, headers: 0, body: 0 };
let shown = 0;
for (const [key, before] of base) {
  const after = head.get(key);
  if (!after) { differing.missing += 1; console.log(`missing ${key}`); continue; }
  for (const field of ['status', 'headers', 'body']) {
    if (before[field] === after[field]) continue;
    differing[field] += 1;
    if (shown++ > 12) continue;
    const [a, b] = [String(before[field]), String(after[field])];
    let at = 0;
    while (a[at] === b[at]) at += 1;
    console.log(`DIFF ${field} | ${key} | at ${at}\n  base ${a.slice(Math.max(0, at - 80), at + 160)}\n  head ${b.slice(Math.max(0, at - 80), at + 160)}`);
  }
}
console.log(`COMPARED ${part}: ${base.size} pages (head ${head.size}) ${JSON.stringify(differing)}`);
process.exit(Object.values(differing).every((count) => count === 0) && base.size === head.size ? 0 : 1);
