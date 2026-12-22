import { readFileSync } from 'node:fs';
const [dump = '', state = '', plan = ''] = process.argv.slice(2);
const { redisTokens, secrets, calls } = JSON.parse(readFileSync(dump, 'utf8'));
const stateText = readFileSync(state, 'utf8');
const planText = new TextDecoder('latin1').decode(Bun.spawnSync(['terraform', 'show', '-json', plan]).stdout);
const bff = secrets.find((s: any) => s.name.endsWith('/bff'));
const values = new Set<string>(redisTokens);
for (const s of secrets) for (const v of s.versions) { let o: any; try { o = JSON.parse(v.value); } catch { values.add(v.value); continue; } for (const x of Object.values(o) as string[]) values.add(/^\w+:\/\/[^:]*:([^@]+)@/.exec(x)?.[1] ?? x); }
const current = bff?.versions.find((v: any) => v.stages.includes('AWSCURRENT'));
const url = current ? JSON.parse(current.value).REDIS_URL : null;
const inUrl = url ? /:([^:@]+)@/.exec(url)?.[1] : null;
const strong = [...values].filter((v) => v.length > 10);
console.log(`  bff versions ${bff?.versions.length ?? 0}, redis tokens set ${redisTokens.length}, bff puts ${calls.filter((c: string) => c.startsWith('PutSecretValue') && c.includes('/bff')).length}`);
console.log(`  jwt ${current ? JSON.parse(current.value).BFF_JWT_SECRET.slice(0, 8) : '-'}; REDIS_URL token == ElastiCache token: ${url ? inUrl === redisTokens.at(-1) : 'no secret yet'}`);
console.log(`  generated values ${strong.length}, in state ${strong.filter((v) => stateText.includes(v)).length}, in plan ${strong.filter((v) => planText.includes(v)).length}`);
