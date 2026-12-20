import { readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { unexpectedKeys, widen } from './argocd-application.ts';
import { type Fields, fields, readResources } from './rendered-manifest.ts';

const workflowExtensions: readonly string[] = ['.yml', '.yaml'];
const mergeGateEvents: readonly string[] = ['pull_request', 'pull_request_target', 'merge_group'];

const allowedKeys = {
  workflow: ['name', 'on', 'permissions', 'concurrency', 'env', 'jobs'],
  job: ['name', 'runs-on', 'timeout-minutes', 'env', 'services', 'defaults', 'steps'],
  jobDefaults: ['run'],
  jobDefaultsRun: ['working-directory'],
  step: ['name', 'uses', 'with', 'run', 'working-directory', 'env'],
} as const satisfies Record<string, readonly string[]>;

const failHidingReasons = new Map<string, string>([
  ['continue-on-error', '이 단계나 job이 실패해도 job·워크플로가 통과한다'],
  ['if', '조건이 거짓이면 건너뛰고, 건너뛴 job은 필수 검사에서도 성공으로 보고된다'],
  ['needs', '앞 job이 실패하거나 건너뛰면 이 job도 건너뛰어 성공으로 보고된다'],
  ['shell', '`bash {0}`처럼 -e 없이 돌게 해 실패한 명령 뒤에도 계속 갈 수 있다'],
  ['background', '실패가 다음 wait 단계로 미뤄진다'],
  ['uses', '재사용 워크플로를 부르면 그 job의 구조가 이 파일에 없다'],
  ['strategy', 'matrix로 갈라진 job마다 continue-on-error가 따로 적용된다'],
]);
const defaultReason = '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다';

const notObject = (location: string, value: unknown): string => `${location}: 객체여야 한다(지금: ${JSON.stringify(value)})`;
const notArray = (location: string, value: unknown): string => `${location}: 배열이어야 한다(지금: ${JSON.stringify(value)})`;

const keyErrors = (location: string, value: Fields, allowed: readonly string[]): string[] =>
  unexpectedKeys(value, allowed).map(
    (key) => `${location}: ${key}가 있다 — ${failHidingReasons.get(key) ?? defaultReason}. ${widen}`,
  );

const defaultsErrors = (location: string, value: unknown): string[] => {
  const defaults = fields(value);
  if (defaults === undefined) return [notObject(location, value)];
  const runLocation = `${location}.run`;
  const run = defaults.run === undefined ? {} : fields(defaults.run);
  return [
    ...keyErrors(location, defaults, allowedKeys.jobDefaults),
    ...(run === undefined ? [notObject(runLocation, defaults.run)] : keyErrors(runLocation, run, allowedKeys.jobDefaultsRun)),
  ];
};

const stepLabel = (step: Fields): string => {
  const label = step.name ?? step.uses;
  return typeof label === 'string' ? `(${label})` : '';
};

const stepErrors = (location: string, value: unknown): string[] => {
  const step = fields(value);
  if (step === undefined) return [notObject(location, value)];
  return keyErrors(`${location}${stepLabel(step)}`, step, allowedKeys.step);
};

const jobErrors = (location: string, value: unknown): string[] => {
  const job = fields(value);
  if (job === undefined) return [notObject(location, value)];
  const steps = job.steps;
  return [
    ...keyErrors(location, job, allowedKeys.job),
    ...(job.defaults === undefined ? [] : defaultsErrors(`${location}.defaults`, job.defaults)),
    ...(Array.isArray(steps)
      ? steps.flatMap((step, index) => stepErrors(`${location}.steps[${index}]`, step))
      : [notArray(`${location}.steps`, steps)]),
  ];
};

const workflowErrors = (workflow: Fields): string[] => {
  const jobs = fields(workflow.jobs);
  return [
    ...keyErrors('워크플로', workflow, allowedKeys.workflow),
    ...(jobs === undefined
      ? [notObject('jobs', workflow.jobs)]
      : Object.entries(jobs).flatMap(([id, job]) => jobErrors(`jobs.${id}`, job))),
  ];
};

const eventsOf = (on: unknown): string[] => {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.filter((event) => typeof event === 'string');
  return Object.keys(fields(on) ?? {});
};

const gatesMerge = (workflow: Fields): boolean => eventsOf(workflow.on).some((event) => mergeGateEvents.includes(event));

type Workflow = { readonly file: string; readonly workflow: Fields } | { readonly file: string; readonly error: string };

const workflowOf = (file: string): Workflow => {
  try {
    const documents = readResources(file);
    const [workflow] = documents;
    return workflow !== undefined && documents.length === 1
      ? { file, workflow }
      : { file, error: `객체 문서가 정확히 하나여야 한다(지금: ${documents.length}개)` };
  } catch (error) {
    return { file, error: (error as Error).message };
  }
};

const fail: (message: string) => never = (message) => {
  console.log(`::error::${message}`);
  process.exit(1);
};

const [directory] = process.argv.slice(2);
if (directory === undefined) fail('워크플로 디렉터리(.github/workflows) 경로를 인자로 준다');

let names: string[] = [];
try {
  names = readdirSync(directory);
} catch (error) {
  fail(`${directory}: 워크플로 디렉터리를 읽을 수 없다: ${(error as Error).message}`);
}

const workflows = names
  .filter((name) => workflowExtensions.includes(extname(name)))
  .sort()
  .map((name) => workflowOf(join(directory, name)));
const gates = workflows.flatMap((entry) => ('workflow' in entry && gatesMerge(entry.workflow) ? [entry] : []));

const findings = [
  ...workflows.flatMap((entry) => ('error' in entry ? [entry] : [])),
  ...gates.flatMap(({ file, workflow }) => workflowErrors(workflow).map((error) => ({ file, error }))),
];
if (findings.length > 0) {
  for (const { file, error } of findings) console.log(`::error file=${file}::${error}`);
  process.exit(1);
}
if (gates.length === 0) {
  fail(`${directory}: PR 머지 전 이벤트(${mergeGateEvents.join(', ')})로 도는 워크플로가 없다`);
}

const jobs = gates.flatMap(({ workflow }) => Object.values(fields(workflow.jobs) ?? {}));
const stepCount = jobs.reduce((count: number, job) => {
  const steps = fields(job)?.steps;
  return count + (Array.isArray(steps) ? steps.length : 0);
}, 0);
const gateNames = gates.map(({ file }) => basename(file)).join(', ');
console.log(
  `PR 검사 워크플로 ${gates.length}개(${gateNames})의 job ${jobs.length}개·단계 ${stepCount}개가 모두 허용 목록 안의 키만 쓴다`,
);
