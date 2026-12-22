import { existsSync, readFileSync } from 'node:fs';
const d = JSON.parse(readFileSync('dump.json', 'utf8'));
const state = existsSync('terraform.tfstate') ? readFileSync('terraform.tfstate', 'utf8') : '';
const plan = new TextDecoder('latin1').decode(Bun.spawnSync(['terraform', 'show', '-json', 'p']).stdout);
const all = [...new Set<string>([...d.owner, ...d.dbOwner, ...d.migrate])];
const now = (l: string[]) => l.at(-1)?.slice(0, 6) ?? '-';
const attr = (t: string, k: string) => { try { return JSON.parse(state).resources.find((r: any) => r.type === t)?.instances[0].attributes[k] ?? '-'; } catch { return '-'; } };
console.log(`  RDS ${now(d.owner)} | db-owner ${now(d.dbOwner)} | bff-migrate ${now(d.migrate)} | RDS==bff-migrate: ${d.migrate.length ? d.owner.at(-1) === d.migrate.at(-1) : 'no secret'} | state password_wo_version ${attr('aws_db_instance', 'password_wo_version')} | values ${all.length}, in state ${all.filter((v) => state.includes(v)).length}, in plan ${all.filter((v) => plan.includes(v)).length} | writes ${d.calls.join(',')}`);
