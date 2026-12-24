// @ts-nocheck
import { it, expect } from 'bun:test';
import { RedisSyncBroker as Old } from '../platform/old-redis-sync-broker';
import { RedisSyncBroker as New } from '../platform/redis-sync-broker';
import { run } from './sim';
it('cmp', async () => {
  const N = Number(process.env.N ?? 300), from = Number(process.env.FROM ?? 0); let bad = 0, lines = 0, warns = 0, unhealed = 0, threw = 0; const c = {}; const ex = [];
  const B = process.env.CONTROL ? Old : New;
  for (let s = from; s < from + N; s++) {
    const opt = { grain: 10, thin: s % 2 === 1 };
    const a = await run(Old, s, opt), b = await run(B, s, opt); lines += a.log.length; warns += b.newWarn;
    for (const l of a.log) { const k = l[1] === 'cmd' || l[1] === 'info' || l[1] === 'warn' ? `${l[1]}:${l[2]}` : l[1]; c[k] = (c[k] ?? 0) + 1; }
    const e = b.log.find((x) => x[1] === 'end'); if (!b.closed && !e[2]) unhealed++;
    if (b.log.some((x) => /THREW/.test(x[1]))) threw++;
    const A = JSON.stringify(a.log), BB = JSON.stringify(b.log);
    if (A !== BB) { bad++; if (ex.length < 4) { const i = a.log.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b.log[i])); ex.push(`${s}@${i} old ${JSON.stringify(a.log.slice(Math.max(0, i - 4), i + 4))} new ${JSON.stringify(b.log.slice(i, i + 4))}`); } }
  }
  console.log(`## control=${process.env.CONTROL ?? 0} 순서 ${N} 줄 ${lines} 다름 ${bad} 새 경고 ${warns} 회복 못 함 ${unhealed} 던짐 ${threw}\n## ${JSON.stringify(c)}`); for (const e of ex) console.log('##', e.slice(0, 900));
}, 3_000_000);
