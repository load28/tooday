import { APP_LOGIN_CONNECTION_LIMIT, READINESS_CONNECTIONS } from '../../apps/bff/src/platform/db/app-login-accounts.ts';
import { type Fields, fields, metadataOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';

const workloadName = 'bff';
const poolSizeKey = 'BFF_PG_POOL_SIZE';

const only = (found: readonly Fields[], label: string): Fields => {
  const [first] = found;
  if (first === undefined || found.length !== 1) throw new Error(`${label}가 정확히 하나여야 한다(${found.length}개)`);
  return first;
};

const positiveInteger = (value: unknown, label: string): number => {
  const number = typeof value === 'string' && value !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) {
    throw new Error(`${label}가 1 이상의 정수가 아니다: ${JSON.stringify(value)}`);
  }
  return number;
};

const input = renderedManifestArgument();

try {
  const resources = readResources(input);
  const named = (kind: string) =>
    fields(
      only(
        resources.filter((resource) => resource.kind === kind && metadataOf(resource).name === workloadName),
        `${kind} ${workloadName}`,
      ).spec,
    ) ?? {};
  const config = only(
    resources.filter((resource) => resource.kind === 'ConfigMap' && fields(resource.data)?.[poolSizeKey] !== undefined),
    `${poolSizeKey}를 가진 ConfigMap`,
  );

  const maxReplicas = positiveInteger(named('HorizontalPodAutoscaler').maxReplicas, 'maxReplicas');
  const rollingUpdate = fields(fields(named('Deployment').strategy)?.rollingUpdate);
  const maxSurge = positiveInteger(rollingUpdate?.maxSurge, 'maxSurge');
  const poolSize = positiveInteger(fields(config.data)?.[poolSizeKey], poolSizeKey);

  const needed = (maxReplicas + maxSurge) * (poolSize + READINESS_CONNECTIONS);
  const sum = `(maxReplicas ${maxReplicas} + maxSurge ${maxSurge}) × (${poolSizeKey} ${poolSize} + 준비 점검 ${READINESS_CONNECTIONS}) = ${needed}`;
  if (needed > APP_LOGIN_CONNECTION_LIMIT) {
    throw new Error(`앱이 쓸 연결이 계정의 연결 한도(${APP_LOGIN_CONNECTION_LIMIT})를 넘는다: ${sum}`);
  }
  console.log(`${input}: ${sum}, 앱 계정의 연결 한도 ${APP_LOGIN_CONNECTION_LIMIT} 안이다`);
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
