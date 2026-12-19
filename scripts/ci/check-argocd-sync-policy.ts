import { applicationOf, unexpectedKeys, widen } from './argocd-application.ts';
import { type Fields, fields, readResources } from './rendered-manifest.ts';

type IgnoredField = { readonly group: string; readonly kind: string; readonly jsonPointer: string };

const allowedAnnotations: readonly string[] = [];
const allowedSyncPolicyKeys: readonly string[] = ['automated', 'syncOptions', 'retry'];
const requiredAutomated: readonly (readonly [key: string, reason: string])[] = [
  ['prune', 'Git에서 지운 리소스를 자동 동기화가 클러스터에서 지운다'],
  ['selfHeal', '클러스터에서 바뀐 값을 Git 값으로 되돌린다'],
];
const automatedKeys: readonly string[] = requiredAutomated.map(([key]) => key);
const allowedSyncOptions: readonly string[] = ['CreateNamespace=true', 'ServerSideApply=true'];
const allowedIgnoreDifferenceKeys: readonly string[] = ['group', 'kind', 'jsonPointers'];
const allowedIgnoredFields: readonly IgnoredField[] = [{ group: 'apps', kind: 'Deployment', jsonPointer: '/spec/replicas' }];

const allowedIgnoredFieldList = allowedIgnoredFields
  .map(({ group, kind, jsonPointer }) => `${group}/${kind} ${jsonPointer}`)
  .join(', ');

const applicationFile = process.argv[2];
if (applicationFile === undefined) {
  console.log('::error::Argo CD Application 파일을 인자로 준다');
  process.exit(1);
}

const automatedErrors = (automated: Fields): string[] => [
  ...unexpectedKeys(automated, automatedKeys).map(
    (key) => `spec.syncPolicy.automated.${key}가 있다 — 허용하는 키는 ${automatedKeys.join(', ')}뿐이다. ${widen}`,
  ),
  ...requiredAutomated
    .filter(([key]) => automated[key] !== true)
    .map(
      ([key, reason]) =>
        `spec.syncPolicy.automated.${key}가 불리언 true여야 한다(지금: ${JSON.stringify(automated[key])}) — true면 ${reason}`,
    ),
];

const syncOptionErrors = (syncOptions: unknown): string[] => {
  if (syncOptions === undefined) return [];
  if (!Array.isArray(syncOptions)) return ['spec.syncPolicy.syncOptions가 배열이어야 한다'];
  return syncOptions.flatMap((option, index) =>
    typeof option === 'string' && allowedSyncOptions.includes(option)
      ? []
      : [
          `spec.syncPolicy.syncOptions[${index}] ${JSON.stringify(option)}는 허용하는 옵션(${allowedSyncOptions.join(', ')})이 아니다 — ` +
            `Argo CD는 옵션을 정확한 문자열로 비교한다. ${widen}`,
        ],
  );
};

const syncPolicyErrors = (syncPolicy: Fields): string[] => {
  const automated = fields(syncPolicy.automated);
  return [
    ...unexpectedKeys(syncPolicy, allowedSyncPolicyKeys).map(
      (key) => `spec.syncPolicy.${key}가 있다 — 허용하는 키는 ${allowedSyncPolicyKeys.join(', ')}뿐이다. ${widen}`,
    ),
    ...(automated === undefined ? ['spec.syncPolicy.automated가 객체로 있어야 한다'] : automatedErrors(automated)),
    ...syncOptionErrors(syncPolicy.syncOptions),
  ];
};

const annotationErrors = (annotations: unknown): string[] => {
  if (annotations === undefined) return [];
  const values = fields(annotations);
  if (values === undefined) return ['metadata.annotations가 객체여야 한다'];
  return unexpectedKeys(values, allowedAnnotations).map(
    (key) =>
      `metadata.annotations.${key}가 있다 — 허용하는 Application 주석(${allowedAnnotations.join(', ') || '없음'}) 밖이다. ` +
      `skip-reconcile은 Application 처리를 멈추고 manifest-generate-paths는 그 경로 밖 파일만 바뀐 커밋을 다시 렌더하지 않는다. ${widen}`,
  );
};

const isAllowedIgnoredField = (group: unknown, kind: unknown, jsonPointer: unknown): boolean =>
  allowedIgnoredFields.some((allowed) => allowed.group === group && allowed.kind === kind && allowed.jsonPointer === jsonPointer);

const jsonPointerErrors = ({ group, kind, jsonPointers }: Fields, index: number): string[] => {
  if (!Array.isArray(jsonPointers) || jsonPointers.length === 0) {
    return [`spec.ignoreDifferences[${index}].jsonPointers가 비어 있지 않은 배열이어야 한다`];
  }
  return jsonPointers.flatMap((jsonPointer, pointerIndex) =>
    isAllowedIgnoredField(group, kind, jsonPointer)
      ? []
      : [
          `spec.ignoreDifferences[${index}].jsonPointers[${pointerIndex}]: ${String(group)}/${String(kind)} ${JSON.stringify(jsonPointer)}는 ` +
            `무시를 허용한 필드(${allowedIgnoredFieldList})가 아니다 — 무시한 필드는 selfHeal이 되돌리지 않는다. ${widen}`,
        ],
  );
};

const ignoreDifferenceErrors = (entry: unknown, index: number): string[] => {
  const item = fields(entry);
  if (item === undefined) return [`spec.ignoreDifferences[${index}]가 객체여야 한다`];
  return [
    ...unexpectedKeys(item, allowedIgnoreDifferenceKeys).map(
      (key) =>
        `spec.ignoreDifferences[${index}].${key}가 있다 — 허용하는 키는 ${allowedIgnoreDifferenceKeys.join(', ')}뿐이다. ${widen}`,
    ),
    ...jsonPointerErrors(item, index),
  ];
};

const ignoreDifferencesErrors = (ignoreDifferences: unknown): string[] => {
  if (ignoreDifferences === undefined) return [];
  if (!Array.isArray(ignoreDifferences)) return ['spec.ignoreDifferences가 배열이어야 한다'];
  return ignoreDifferences.flatMap(ignoreDifferenceErrors);
};

const specErrors = (spec: Fields): string[] => {
  const syncPolicy = fields(spec.syncPolicy);
  return [
    ...(syncPolicy === undefined ? ['spec.syncPolicy가 객체로 있어야 한다'] : syncPolicyErrors(syncPolicy)),
    ...ignoreDifferencesErrors(spec.ignoreDifferences),
  ];
};

const applicationErrors = ({ metadata, spec }: { readonly metadata: Fields; readonly spec: Fields }): string[] => [
  ...annotationErrors(metadata.annotations),
  ...specErrors(spec),
];

try {
  const application = applicationOf(readResources(applicationFile));
  const errors = 'error' in application ? [application.error] : applicationErrors(application);
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${applicationFile}::${error}`);
    process.exit(1);
  }
  console.log(
    `${applicationFile}: 허용하지 않은 Application 주석이 없고, spec.syncPolicy.automated는 prune·selfHeal이 true이고 syncOptions는 ${allowedSyncOptions.join(', ')} 안에 있으며, ` +
      `spec.ignoreDifferences가 무시하는 필드는 ${allowedIgnoredFieldList} 안에 있다`,
  );
} catch (error) {
  console.log(`::error file=${applicationFile}::${(error as Error).message}`);
  process.exit(1);
}
