import { join } from 'node:path';
import { type Fields, fields, isKind, nameOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';
import { workloads } from './workloads.ts';

type SecretUse = { readonly at: string; readonly value: unknown };
type AllowedUses = Readonly<Record<string, readonly SecretUse[]>>;
type Source = { readonly path: string; readonly read: () => readonly Fields[]; readonly allowed: AllowedUses };

const container = 'spec.template.spec.containers[]';

const ownerJobUses: readonly SecretUse[] = [
  { at: `${container}.env[].valueFrom.secretKeyRef`, value: { name: 'bff-secrets', key: 'DATABASE_URL' } },
  { at: `${container}.envFrom[].secretRef`, value: { name: 'bff-migrate-secrets' } },
];

const deployedUses: AllowedUses = {
  'Deployment tooday/bff': [{ at: `${container}.envFrom[].secretRef`, value: { name: 'bff-secrets' } }],
  'Deployment tooday/web': [],
  'Job tooday/bff-migrate': ownerJobUses,
};

const operationUses: AllowedUses = { 'Job tooday/bff-owner-command-': ownerJobUses };

const secretUsesIn = (value: unknown, at: string): readonly SecretUse[] => {
  if (Array.isArray(value)) return value.flatMap((item) => secretUsesIn(item, `${at}[]`));
  return Object.entries(fields(value) ?? {}).flatMap(([key, child]) =>
    /secret/i.test(key) ? [{ at: `${at}.${key}`, value: child }] : secretUsesIn(child, `${at}.${key}`),
  );
};

const usesOf = (workload: Fields): readonly SecretUse[] =>
  [...secretUsesIn(workload.spec, 'spec')].sort((a, b) => a.at.localeCompare(b.at));

const shown = (uses: readonly SecretUse[] | undefined): string => (uses === undefined ? '없음' : JSON.stringify(uses));

const readDirectory = (directory: string): readonly Fields[] =>
  [...new Bun.Glob('**/*').scanSync({ cwd: directory, dot: true })]
    .sort()
    .flatMap((file) => readResources(join(directory, file)));

const check = ({ path, read, allowed }: Source): boolean => {
  const found = read()
    .filter((resource) => workloads.some((kind) => isKind(resource, kind)))
    .map((workload) => ({ label: `${String(workload.kind)} ${nameOf(workload)}`, uses: usesOf(workload) }));
  const missing = Object.keys(allowed)
    .filter((label) => !found.some((workload) => workload.label === label))
    .map((label) => ({ label, uses: undefined }));
  const wrong = [...missing, ...found].filter(({ label, uses }) => !Bun.deepEquals(uses, allowed[label]));
  for (const { label, uses } of wrong) {
    console.log(
      `::error file=${path}::${label}: 비밀을 받는 자리가 정해 둔 것과 같아야 한다(정한 것: ${shown(allowed[label])} / 지금: ${shown(uses)}) — ` +
        '표의 소유자 계정(bff-migrate-secrets)은 마이그레이션 Job과 소유자 운영 명령의 Job만 받고, 두 Job은 앱의 비밀에서 DATABASE_URL만 받는다',
    );
  }
  if (wrong.length > 0) return false;
  console.log(`${path}: 워크로드 ${found.length}개(${found.map(({ label }) => label).join(', ')})가 정해 둔 비밀만 받는다`);
  return true;
};

const passes = (source: Source): boolean => {
  try {
    return check(source);
  } catch (error) {
    console.log(`::error file=${source.path}::${(error as Error).message}`);
    return false;
  }
};

const rendered = renderedManifestArgument();
const operations = process.argv[3];
if (operations === undefined) {
  console.log('::error::overlay 밖에서 만드는 워크로드의 폴더(deploy/k8s/operations)를 두 번째 인자로 준다');
  process.exit(1);
}
const results = [
  { path: rendered, read: () => readResources(rendered), allowed: deployedUses },
  { path: operations, read: () => readDirectory(operations), allowed: operationUses },
].map(passes);
process.exit(results.every(Boolean) ? 0 : 1);
