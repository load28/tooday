import { widen } from './argocd-application.ts';
import { canonicalWave, canonicalWaveDescription, hookKey, syncHook, syncWaveKey } from './argocd-sync-order.ts';
import {
  type Fields,
  fields,
  isKind,
  metadataOf,
  nameOf,
  type ResourceKind,
  readResources,
  renderedManifestArgument,
} from './rendered-manifest.ts';

type Run = { readonly hook: string | undefined; readonly description: string; readonly reason: string };
type Stage = { readonly name: string; readonly kinds: readonly ResourceKind[]; readonly run: Run; readonly reason: string };
type Placed = { readonly label: string; readonly stage: number; readonly wave: number | undefined };
type Checked = { readonly placed: readonly Placed[]; readonly errors: readonly string[] };

const appliedResource: Run = {
  hook: undefined,
  description: '없어야',
  reason: '훅이 아닌 일반 리소스여야 Sync 단계에서 웨이브 순서대로 적용되고 동기화 상태 비교에 들어간다',
};
const syncHookJob: Run = {
  hook: syncHook,
  description: `정확히 ${syncHook}여야`,
  reason:
    'Job의 spec.template은 바꿀 수 없어 동기화마다 새로 만드는 훅이어야 하고, Sync 훅이어야 일반 리소스와 같은 Sync 단계에서 웨이브로 순서가 정해진다',
};

const stages: readonly Stage[] = [
  {
    name: '설정·비밀',
    kinds: [
      { apiVersion: 'v1', kind: 'ConfigMap' },
      { apiVersion: 'v1', kind: 'Secret' },
      { apiVersion: 'external-secrets.io/v1', kind: 'ExternalSecret' },
    ],
    run: appliedResource,
    reason: '마이그레이션 Job과 앱이 읽는 설정·비밀은 가장 먼저 준비되어야 한다',
  },
  {
    name: '마이그레이션',
    kinds: [{ apiVersion: 'batch/v1', kind: 'Job' }],
    run: syncHookJob,
    reason: '스키마는 새 코드가 뜨기 전에 바뀌어야 하고, BFF Pod는 부팅 때 마이그레이션을 돌리지 않는다',
  },
  {
    name: '앱',
    kinds: [{ apiVersion: 'apps/v1', kind: 'Deployment' }],
    run: appliedResource,
    reason: '새 코드는 앞 단계가 준비한 설정·비밀과 바뀐 스키마로 뜬다',
  },
];

const workloadKinds: readonly string[] = [
  'Deployment',
  'ReplicaSet',
  'StatefulSet',
  'DaemonSet',
  'Job',
  'CronJob',
  'Pod',
  'ReplicationController',
];
const orderedKinds = new Set([...stages.flatMap(({ kinds }) => kinds.map(({ kind }) => kind)), ...workloadKinds]);

const kindList = (kinds: readonly ResourceKind[]): string =>
  kinds.map(({ apiVersion, kind }) => `${apiVersion} ${kind}`).join(', ');
const stageKindList = kindList(stages.flatMap(({ kinds }) => kinds));
const shown = (value: unknown): string => (value === undefined ? '없음' : JSON.stringify(value));

type Wave = { readonly value: number } | { readonly error: string };
const waveOf = (annotations: Fields): Wave => {
  const text = annotations[syncWaveKey];
  if (text === undefined) return { value: 0 };
  if (typeof text === 'string' && canonicalWave.test(text)) return { value: Number(text) };
  return {
    error: `${syncWaveKey} 값을 웨이브 정수로 읽을 수 없다(지금: ${JSON.stringify(text)}) — ${canonicalWaveDescription}여야 한다`,
  };
};

const runErrors = ({ hook, description, reason }: Run, value: unknown): string[] =>
  value === hook ? [] : [`${hookKey} 값이 ${description} 한다(지금: ${shown(value)}) — ${reason}`];

const annotationsOf = (resource: Fields): Fields | undefined => {
  const { annotations } = metadataOf(resource);
  return annotations === undefined ? {} : fields(annotations);
};

const placeResource = (resource: Fields): Checked => {
  const label = `${String(resource.kind)} ${nameOf(resource)}`;
  const index = stages.findIndex(({ kinds }) => kinds.some((kind) => isKind(resource, kind)));
  const stage = stages[index];
  if (stage === undefined) {
    return {
      placed: [],
      errors: [
        `${label}: ${String(resource.apiVersion)} ${String(resource.kind)}는 동기화 단계가 정해지지 않았다(단계 표의 종류: ${stageKindList}) — ${widen}`,
      ],
    };
  }
  const annotations = annotationsOf(resource);
  if (annotations === undefined) {
    return { placed: [{ label, stage: index, wave: undefined }], errors: [`${label}: metadata.annotations가 객체여야 한다`] };
  }
  const wave = waveOf(annotations);
  const errors = [...runErrors(stage.run, annotations[hookKey]), ...('error' in wave ? [wave.error] : [])];
  return {
    placed: [{ label, stage: index, wave: 'value' in wave ? wave.value : undefined }],
    errors: errors.map((error) => `${label}: ${error}`),
  };
};

const missingStageErrors = (placed: readonly Placed[]): string[] =>
  stages.flatMap(({ name, kinds, reason }, index) =>
    placed.some(({ stage }) => stage === index) ? [] : [`${name} 단계 리소스(${kindList(kinds)})가 렌더에 없다 — ${reason}`],
  );

const wavesIn = (placed: readonly Placed[], stage: number): { label: string; wave: number }[] =>
  placed.flatMap(({ label, stage: placedStage, wave }) => (placedStage === stage && wave !== undefined ? [{ label, wave }] : []));

const orderErrors = (placed: readonly Placed[]): string[] =>
  stages.flatMap((current, index) => {
    const next = stages[index + 1];
    if (next === undefined) return [];
    return wavesIn(placed, index).flatMap((before) =>
      wavesIn(placed, index + 1)
        .filter((after) => before.wave >= after.wave)
        .map(
          (after) =>
            `${before.label}(웨이브 ${before.wave})가 ${after.label}(웨이브 ${after.wave})보다 앞 웨이브여야 한다 — ` +
            `${current.name} → ${next.name}: ${current.reason}`,
        ),
    );
  });

const waveRange = (waves: readonly number[]): string => {
  const low = Math.min(...waves);
  const high = Math.max(...waves);
  return low === high ? `${low}` : `${low}~${high}`;
};

const stageSummary = (placed: readonly Placed[]): string =>
  stages
    .map(({ name }, index) => {
      const waves = wavesIn(placed, index).map(({ wave }) => wave);
      return `${name} ${waves.length}개 웨이브 ${waveRange(waves)}`;
    })
    .join(', ');

const input = renderedManifestArgument();

try {
  const resources = readResources(input);
  const checked = resources.filter(({ kind }) => typeof kind === 'string' && orderedKinds.has(kind)).map(placeResource);
  const placed = checked.flatMap((result) => result.placed);
  const errors = [...checked.flatMap((result) => result.errors), ...missingStageErrors(placed), ...orderErrors(placed)];
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${input}::${error}`);
    process.exit(1);
  }
  console.log(
    `${input}: 리소스 ${resources.length}개 중 동기화 순서 대상 ${placed.length}개가 단계 순서를 지킨다 — ${stageSummary(placed)}`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
