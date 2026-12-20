import { widen } from './argocd-application.ts';
import { type Fields, fields, metadataOf, nameOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';

type ResourceKind = { readonly apiVersion: string; readonly kind: string };
type ValueRule = { readonly accepts: (value: string) => boolean; readonly description: string };
type AllowedAnnotation = {
  readonly key: string;
  readonly kinds: readonly ResourceKind[] | 'all';
  readonly value: ValueRule;
  readonly reason: string;
};

const checkedNamespaces: readonly string[] = ['argocd.argoproj.io', 'helm.sh'];
const job: ResourceKind = { apiVersion: 'batch/v1', kind: 'Job' };
const exactly = (expected: string): ValueRule => ({
  accepts: (value) => value === expected,
  description: `정확히 ${expected}`,
});
const canonicalInteger = /^(0|-?[1-9][0-9]{0,8})$/;

const allowedAnnotations: readonly AllowedAnnotation[] = [
  {
    key: 'argocd.argoproj.io/sync-wave',
    kinds: 'all',
    value: {
      accepts: (value) => canonicalInteger.test(value),
      description: '+ 기호·앞자리 0·-0이 없는 9자리 이하 10진 정수',
    },
    reason: 'Argo CD는 정수로 읽지 못한 웨이브를 오류 없이 helm.sh/hook-weight 값이나 0으로 바꿔 동기화 순서가 달라진다',
  },
  {
    key: 'argocd.argoproj.io/hook',
    kinds: [job],
    value: exactly('Sync'),
    reason:
      '훅은 동기화 상태·드리프트 비교에서 빠지므로 동기화마다 한 번 도는 Job에만 두고, 다른 값은 적용 시점이나 적용 여부를 바꾼다',
  },
  {
    key: 'argocd.argoproj.io/hook-delete-policy',
    kinds: [job],
    value: exactly('BeforeHookCreation'),
    reason: '삭제 정책은 훅 Job에만 의미가 있고, BeforeHookCreation은 다음 동기화에서 이전 Job을 지우고 새로 만든다',
  },
];

const allowedKeyList = allowedAnnotations.map(({ key }) => key).join(', ');
const kindList = (kinds: readonly ResourceKind[]): string =>
  kinds.map(({ apiVersion, kind }) => `${apiVersion} ${kind}`).join(', ');

const isChecked = (key: string): boolean => {
  const slash = key.indexOf('/');
  if (slash < 0) return false;
  const prefix = key.slice(0, slash).toLowerCase();
  return checkedNamespaces.some((namespace) => prefix === namespace || prefix.endsWith(`.${namespace}`));
};

const kindErrors = ({ key, kinds, reason }: AllowedAnnotation, resource: Fields): string[] =>
  kinds === 'all' || kinds.some(({ apiVersion, kind }) => resource.apiVersion === apiVersion && resource.kind === kind)
    ? []
    : [`${key}는 ${kindList(kinds)}에만 둔다(지금: ${String(resource.apiVersion)} ${String(resource.kind)}) — ${reason}`];

const valueErrors = ({ key, value: rule, reason }: AllowedAnnotation, value: unknown): string[] => {
  if (typeof value !== 'string') return [`${key} 값이 문자열이어야 한다(지금: ${JSON.stringify(value)})`];
  return rule.accepts(value) ? [] : [`${key} 값이 ${rule.description}여야 한다(지금: ${JSON.stringify(value)}) — ${reason}`];
};

const annotationErrors = (resource: Fields, key: string, value: unknown): string[] => {
  const allowed = allowedAnnotations.find((annotation) => annotation.key === key);
  if (allowed === undefined) {
    return [
      `${key}가 있다 — 허용하는 Argo CD·Helm 주석(${allowedKeyList}) 밖이다. ` +
        `이 이름공간 주석은 리소스를 Argo CD의 일반 적용·비교·정리에서 뺄 수 있다(예: sync-options Prune=false면 Git에서 지워도 남는다). ${widen}`,
    ];
  }
  return [...kindErrors(allowed, resource), ...valueErrors(allowed, value)];
};

const checkedAnnotations = (annotations: Fields): [string, unknown][] =>
  Object.entries(annotations).filter(([key]) => isChecked(key));

const resourceErrors = (resource: Fields): string[] => {
  const label = `${String(resource.kind)} ${nameOf(resource)}`;
  const { annotations } = metadataOf(resource);
  if (annotations === undefined) return [];
  const values = fields(annotations);
  if (values === undefined) return [`${label}: metadata.annotations가 객체여야 한다`];
  return checkedAnnotations(values).flatMap(([key, value]) =>
    annotationErrors(resource, key, value).map((error) => `${label}: ${error}`),
  );
};

const input = renderedManifestArgument();

try {
  const resources = readResources(input);
  const errors = resources.flatMap(resourceErrors);
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${input}::${error}`);
    process.exit(1);
  }
  const checkedCount = resources.flatMap((resource) => checkedAnnotations(fields(metadataOf(resource).annotations) ?? {})).length;
  console.log(
    `${input}: 리소스 ${resources.length}개의 Argo CD·Helm 주석 ${checkedCount}개가 모두 허용 목록(${allowedKeyList}) 안에 있고 종류·값 규칙에 맞는다`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
