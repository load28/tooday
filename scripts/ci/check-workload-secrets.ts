import { type Fields, fields, isKind, nameOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';
import { workloads } from './workloads.ts';

type SecretUse = { readonly at: string; readonly value: unknown };

const container = 'spec.template.spec.containers[]';

const allowedUses: Readonly<Record<string, readonly SecretUse[]>> = {
  'Deployment tooday/bff': [{ at: `${container}.envFrom[].secretRef`, value: { name: 'bff-secrets' } }],
  'Deployment tooday/web': [],
  'Job tooday/bff-migrate': [
    { at: `${container}.env[].valueFrom.secretKeyRef`, value: { name: 'bff-secrets', key: 'DATABASE_URL' } },
    { at: `${container}.envFrom[].secretRef`, value: { name: 'bff-migrate-secrets' } },
  ],
};

const secretUsesIn = (value: unknown, at: string): readonly SecretUse[] => {
  if (Array.isArray(value)) return value.flatMap((item) => secretUsesIn(item, `${at}[]`));
  return Object.entries(fields(value) ?? {}).flatMap(([key, child]) =>
    /secret/i.test(key) ? [{ at: `${at}.${key}`, value: child }] : secretUsesIn(child, `${at}.${key}`),
  );
};

const usesOf = (workload: Fields): readonly SecretUse[] =>
  [...secretUsesIn(workload.spec, 'spec')].sort((a, b) => a.at.localeCompare(b.at));

const shown = (uses: readonly SecretUse[] | undefined): string => (uses === undefined ? '없음' : JSON.stringify(uses));

const input = renderedManifestArgument();
try {
  const rendered = Object.fromEntries(
    readResources(input)
      .filter((resource) => workloads.some((kind) => isKind(resource, kind)))
      .map((resource) => [`${String(resource.kind)} ${nameOf(resource)}`, usesOf(resource)]),
  );
  const labels = [...new Set([...Object.keys(allowedUses), ...Object.keys(rendered)])];
  const wrong = labels.filter((label) => !Bun.deepEquals(rendered[label], allowedUses[label]));
  for (const label of wrong) {
    console.log(
      `::error file=${input}::${label}: 비밀을 받는 자리가 정해 둔 것과 같아야 한다(정한 것: ${shown(allowedUses[label])} / 지금: ${shown(rendered[label])}) — ` +
        '표의 소유자 계정(bff-migrate-secrets)은 마이그레이션 Job만 받고, Job은 앱의 비밀에서 DATABASE_URL만 받는다',
    );
  }
  if (wrong.length > 0) process.exit(1);
  console.log(`${input}: 워크로드 ${labels.length}개(${labels.join(', ')})가 정해 둔 비밀만 받는다`);
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
