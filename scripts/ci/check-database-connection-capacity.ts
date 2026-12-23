import { readFileSync } from 'node:fs';
import { APP_LOGIN_CONNECTION_LIMIT, APP_LOGINS } from '../../apps/bff/src/platform/db/app-login-accounts.ts';
import { fields } from './rendered-manifest.ts';
import { readConfigInspect } from './terraform-config-inspect.ts';

const variableName = 'db_instance_class';
const defaultMaxConnections = new Map([
  ['db.t4g.small', 189],
  ['db.t4g.medium', 400],
  ['db.t4g.large', 823],
]);
const ownerJobConnections = 1;
const operationsConnections = 10;
const usableRatio = 0.8;

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [input] = process.argv.slice(2);
if (input === undefined) fail('terraform-config-inspect --json 출력 파일 경로를 인자로 준다');

const config = readConfigInspect(readFileSync(input, 'utf8'));
if ('error' in config) fail(`${input}: ${config.error}`);

const instanceClass = fields(fields(config.module.variables)?.[variableName])?.default;
if (typeof instanceClass !== 'string') fail(`${input}: variable "${variableName}"의 기본값이 문자열이 아니다`);

const maxConnections = defaultMaxConnections.get(instanceClass);
if (maxConnections === undefined) {
  fail(
    `${input}: ${instanceClass}의 max_connections를 모른다. docs/operations/database.md의 "연결 한도"대로 값을 구해 이 검사의 표에 적는다`,
  );
}

const usable = Math.floor(maxConnections * usableRatio);
const needed = APP_LOGINS.length * APP_LOGIN_CONNECTION_LIMIT + ownerJobConnections + operationsConnections;
const sum =
  `앱 계정 ${APP_LOGINS.length} × 한도 ${APP_LOGIN_CONNECTION_LIMIT} + Job ${ownerJobConnections} + 운영 여유 ${operationsConnections} = ${needed}, ` +
  `${instanceClass}의 max_connections ${maxConnections} × ${usableRatio} = ${usable}`;
if (needed > usable) fail(`${input}: 두 앱 계정이 한도를 채우면 소유자의 자리가 모자란다: ${sum}`);

console.log(sum);
