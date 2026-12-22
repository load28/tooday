import { existsSync, readFileSync } from 'node:fs';

const dump = (await (await fetch('http://127.0.0.1:4600/_/dump')).json()) as Record<'rds' | 'dbOwner' | 'migrate' | 'calls', string[]>;
const state = existsSync('terraform.tfstate') ? readFileSync('terraform.tfstate', 'utf8') : '';
const plan = Bun.spawnSync(['terraform', 'show', '-json', 'p']).stdout.toString();
const values = [...new Set([...dump.rds, ...dump.dbOwner, ...dump.migrate])];
const now = (list: string[]) => list.at(-1)?.slice(0, 5) ?? '-';
const versionOf = state === '' ? '-' : JSON.parse(state).resources.find((r: { type: string }) => r.type === 'aws_db_instance')?.instances[0]?.attributes.password_wo_version;
console.log(`     RDS ${now(dump.rds)} | db-owner ${now(dump.dbOwner)} | bff-migrate ${now(dump.migrate)} | SAME=${dump.rds.at(-1) !== undefined && dump.rds.at(-1) === dump.migrate.at(-1)} | password_wo_version ${versionOf} | made ${values.length}, state ${values.filter((v) => state.includes(v)).length}, plan ${values.filter((v) => plan.includes(v)).length}`);
console.log(`     calls ${dump.calls.join(', ')}`);
