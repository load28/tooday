import { inflateSync } from 'node:zlib';
import { boot, halt, list, M, openProject, page, person, settle, sql, VARIANTS, waitFor } from './base.ts';
await boot();
const { projectId, userId } = await person();
await sql`insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, sync_seq) select gen_random_uuid(), ${userId}, ${projectId}, '업무 ' || i || case i % 7 when 0 then repeat(' 아주 긴 제목', 30) when 3 then ' ที่นี่ g̈y' when 4 then ' مرحبا' else '' end, to_char(date '2025-01-01' + i, 'YYYY-MM-DD'), '09:00', 30, 'todo', 'a' || lpad(i::text, 6, '0'), 1 from generate_series(1, 1000) i`;
function decode(b64: string) {
  const b = Buffer.from(b64, 'base64'); let at = 8; const idat: Buffer[] = []; let w = 0, h = 0, bpp = 4;
  while (at < b.length) { const len = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8), d = b.subarray(at + 8, at + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = d[9] === 6 ? 4 : 3; } if (type === 'IDAT') idat.push(d); at += 12 + len; }
  const raw = inflateSync(Buffer.concat(idat)), s = w * bpp, out = Buffer.alloc(s * h);
  for (let y = 0; y < h; y++) { const f = raw[y * (s + 1)]; for (let x = 0; x < s; x++) { const a = x >= bpp ? out[y * s + x - bpp]! : 0, u = y ? out[(y - 1) * s + x]! : 0, c = y && x >= bpp ? out[(y - 1) * s + x - bpp]! : 0; const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); const add = f === 0 ? 0 : f === 1 ? a : f === 2 ? u : f === 3 ? (a + u) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? u : c; out[y * s + x] = (raw[y * (s + 1) + 1 + x]! + add) & 255; } }
  return { w, h, bpp, out };
}
const shots: Record<string, Record<string, string>> = {};
for (const size of [20, 9, 24]) for (const v of [...VARIANTS, ...VARIANTS].map((x, i) => `${x}#${i >> 1}`)) {
  const name = v.split('#')[0]!;
  await page.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: 13 } });
  await openProject(name, projectId, 1000);
  const shot = async (k: string) => { await settle(); await Bun.sleep(600); (shots[`${size} ${k}`] ??= {})[v] = (await page.send('Page.captureScreenshot', { format: 'png' })).data; };
  await page.evaluate(`${M}.scrollTo(0, 30000)`); await shot('30000');
  await page.evaluate(`${list}.find((b) => b.getBoundingClientRect().top > 200).click()`); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/tasks/')) throw new Error('x'); }); await settle();
  await page.back(); await waitFor(async () => { if (!(await page.evaluate('location.pathname')).startsWith('/projects/')) throw new Error('x'); });
  await shot('뒤로');
  await page.evaluate(`${M}.scrollTo(0, 0)`); await settle();
}
for (const [k, by] of Object.entries(shots)) { const keys = Object.keys(by), a = decode(by[keys[0]!]!); for (const o of keys.slice(1)) { const b = decode(by[o]!); let count = 0, max = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0; for (let i = 0; i < a.out.length; i++) { const d = Math.abs(a.out[i]! - b.out[i]!); if (d) { count++; max = Math.max(max, d); const p = Math.floor(i / a.bpp), x = p % a.w, y = Math.floor(p / a.w); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } } console.log(`PIX ${k} ${keys[0]} : ${o} 다른 값 ${count}${count ? ` 최대 ${max} 자리 (${x0},${y0})-(${x1},${y1}) / ${a.w}×${a.h}` : ''}`); } }
await halt();
