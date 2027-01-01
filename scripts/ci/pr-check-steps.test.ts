import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { type Fields, fields, readResources } from './rendered-manifest.ts';

const repo = join(import.meta.dir, '../..');
const workflowsDir = join(repo, '.github/workflows');
const toolStepsFile = '.github/pr-tool-steps.yml';
const guards: readonly string[] = [
  'bun test ./scripts/ci/pr-check-steps.test.ts',
  'bun scripts/ci/check-pr-workflow-keys.ts .github/workflows',
];

const bunTest = /^bun test((?: \.\/scripts\/[\w./-]+\.test\.ts)+)$/;
const ownScript = /^(?:bun (?:\.\.\/\.\.\/)?(scripts\/ci\/[\w-]+\.ts)|(scripts\/ci\/[\w-]+\.sh))(?: (?:[\w./-]+|"[^"]*"))*$/;

const filesOf = (command: string): readonly string[] => {
  const tests = bunTest.exec(command)?.[1];
  if (tests !== undefined) return tests.split(' ./').slice(1);
  const [, script, shellScript] = ownScript.exec(command) ?? [];
  return [script, shellScript].filter((file) => file !== undefined);
};

const ownStepKeys: readonly string[] = ['name', 'run', 'working-directory'];

const isOwnStep = (step: Fields): boolean =>
  typeof step.run === 'string' &&
  filesOf(step.run.trim()).length > 0 &&
  (step['working-directory'] ?? '.') === '.' &&
  Object.keys(step).every((key) => ownStepKeys.includes(key));

const stepsOf = ({ steps }: Fields): readonly Fields[] => (Array.isArray(steps) ? steps.map((step) => fields(step) ?? {}) : []);

const withoutActionVersion = (step: Fields): Fields =>
  typeof step.uses === 'string' ? { ...step, uses: step.uses.replace(/@.*$/, '') } : step;

const envNames = (env: unknown): readonly unknown[] => {
  const variables = fields(env);
  return variables === undefined ? [env] : Object.keys(variables);
};

const toolJob = (workflow: Fields, job: Fields): Fields => ({
  env: [workflow.env, job.env].filter((env) => env !== undefined).flatMap(envNames),
  ...(job.defaults === undefined ? {} : { defaults: job.defaults }),
  steps: stepsOf(job)
    .filter((step) => !isOwnStep(step))
    .map(withoutActionVersion),
});

const pushesEveryMainCommit = (filter: unknown): boolean => {
  if (filter === null) return true;
  const push = fields(filter);
  if (push === undefined) return false;
  const narrowing = ['paths', 'paths-ignore', 'tags', 'tags-ignore', 'branches-ignore'];
  if (narrowing.some((key) => push[key] !== undefined)) return false;
  return push.branches === undefined || (Array.isArray(push.branches) && push.branches.includes('main'));
};

const runsOnEveryCommit = ({ on }: Fields): boolean => {
  const events = [on].flat();
  if (events.includes('pull_request') || events.includes('push')) return true;
  const triggers = fields(on);
  return (
    triggers !== undefined && (triggers.pull_request === null || ('push' in triggers && pushesEveryMainCommit(triggers.push)))
  );
};

const workflows = Object.fromEntries(
  readdirSync(workflowsDir)
    .filter((file) => ['.yml', '.yaml'].includes(extname(file)))
    .sort()
    .flatMap((file) => readResources(join(workflowsDir, file)).map((workflow) => [file, workflow] as const))
    .filter(([, workflow]) => runsOnEveryCommit(workflow)),
);

const jobsOf = (workflow: Fields): readonly (readonly [string, Fields])[] =>
  Object.entries(fields(workflow.jobs) ?? {}).map(([id, job]) => [id, fields(job) ?? {}]);

const calledFilesOf = (workflow: Fields): readonly string[] =>
  jobsOf(workflow)
    .flatMap(([, job]) => stepsOf(job))
    .flatMap(({ run }) => (typeof run === 'string' ? run.trim().split('\n').flatMap(filesOf) : []));

describe('표에 적지 않는 단계', () => {
  test.each([
    'bun test ./scripts/a.test.ts',
    'bun test ./scripts/ci/a.test.ts ./scripts/ci/b.test.ts',
    'bun scripts/ci/check-a.ts',
    'bun ../../scripts/ci/check-a.ts deploy/terraform "$RUNNER_TEMP/a.json"',
    'scripts/ci/check-a.sh',
  ])('scripts의 파일만 부르는 한 줄이다: %s', (run) => {
    expect(isOwnStep({ name: 'A', run })).toBe(true);
    expect(isOwnStep({ name: 'A', run, 'working-directory': '.' })).toBe(true);
  });

  test.each([
    'bun test',
    'bun test ./scripts',
    'bun test -t a ./scripts/a.test.ts',
    'bun test ./scripts/a.test.ts --only',
    'bun test ./scripts/a.test.ts || true',
    'bun scripts/ci/check-a.ts || true',
    'bun scripts/ci/check-a.ts; true',
    'bun scripts/ci/check-a.ts &',
    'bun scripts/ci/check-a.ts | cat',
    'bun --silent scripts/ci/check-a.ts',
    'echo bun test ./scripts/a.test.ts',
    'echo bun scripts/ci/check-a.ts',
    '! scripts/ci/check-a.sh',
    'bun scripts/ci/check-a.ts\nexit 0',
    'set +e\nscripts/ci/check-a.sh',
    'terraform test',
  ])('다른 것이 섞이면 표에 적는다: %j', (run) => {
    expect(isOwnStep({ name: 'A', run })).toBe(false);
  });

  test.each([
    { 'working-directory': 'apps/bff' },
    { env: { BUN_OPTIONS: '-t a' } },
    { if: false },
    { 'continue-on-error': true },
  ])('실행을 바꾸는 키가 있으면 표에 적는다: %j', (extra) => {
    expect(isOwnStep({ name: 'A', run: 'bun test ./scripts/a.test.ts', ...extra })).toBe(false);
  });
});

test('검증 워크플로는 필터 없는 pull_request나 main의 모든 커밋에 도는 push로 돈다', () => {
  expect(runsOnEveryCommit({ on: { pull_request: null, push: { branches: ['main'] } } })).toBe(true);
  expect(runsOnEveryCommit({ on: 'pull_request' })).toBe(true);
  expect(runsOnEveryCommit({ on: ['push', 'pull_request'] })).toBe(true);
  expect(runsOnEveryCommit({ on: { pull_request: null } })).toBe(true);
  expect(runsOnEveryCommit({ on: 'push' })).toBe(true);
  expect(runsOnEveryCommit({ on: ['push'] })).toBe(true);
  expect(runsOnEveryCommit({ on: { push: null } })).toBe(true);
  expect(runsOnEveryCommit({ on: { push: { branches: ['main'] }, workflow_dispatch: null } })).toBe(true);
  expect(runsOnEveryCommit({ on: { pull_request: { paths: ['apps/**'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { push: { branches: ['main'], paths: ['native/**'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { push: { branches: ['main'], 'paths-ignore': ['docs/**'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { push: { branches: ['release/*'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { push: { tags: ['v*'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { push: { 'branches-ignore': ['main'] } } })).toBe(false);
  expect(runsOnEveryCommit({ on: { workflow_dispatch: null, schedule: [{ cron: '0 0 * * 1' }] } })).toBe(false);
});

test.each([
  { workflow: { env: { A: '1' } }, job: { env: { B: '2' } }, env: ['A', 'B'] },
  { workflow: {}, job: {}, env: [] },
  { workflow: { env: '${{ fromJSON(vars.A) }}' }, job: {}, env: ['${{ fromJSON(vars.A) }}'] },
  { workflow: { env: { A: '1' } }, job: { env: '${{ fromJSON(vars.B) }}' }, env: ['A', '${{ fromJSON(vars.B) }}'] },
])('env는 이름을, 이름을 읽을 수 없는 값이면 그 값을 표와 비교한다: %j', ({ workflow, job, env }) => {
  expect(toolJob(workflow, job).env).toEqual(env);
});

describe('검증 워크플로의 단계', () => {
  const inRepo = (pattern: string): readonly string[] => [...new Bun.Glob(pattern).scanSync({ cwd: repo })].sort();
  const tests = inRepo('scripts/**/*.test.ts');
  const ciFiles = inRepo('scripts/ci/**/*').filter((file) => !tests.includes(file));
  const transpiler = new Bun.Transpiler({ loader: 'ts' });
  const importsOf = (file: string): readonly string[] =>
    transpiler.scanImports(readFileSync(join(repo, file), 'utf8')).map(({ path }) => join(dirname(file), path));
  const imported = inRepo('scripts/**/*.ts')
    .filter((file) => !tests.includes(file))
    .flatMap(importsOf);
  const entryPoints = ciFiles.filter((file) => !imported.includes(file));
  const called = [...new Set(Object.values(workflows).flatMap(calledFilesOf))];

  test('scripts의 모든 테스트와, 다른 스크립트가 import하지 않는 scripts/ci의 모든 파일을 부른다', () => {
    const uncalled = [...tests, ...entryPoints].filter((file) => !called.includes(file));
    expect(
      uncalled,
      '검증 워크플로(필터 없는 PR이나 main의 모든 커밋에 도는 것)가 아래 파일을 부르지 않는다. .github/workflows/test.yml이나 security.yml에 ' +
        '`bun test ./<테스트 파일>` 또는 `bun <스크립트> <인자>` 한 줄로 된 단계를 둔다. ' +
        '테스트만 쓰는 모듈은 scripts/ci 밖에 두고, 쓰지 않는 파일은 지운다',
    ).toEqual([]);
  });

  test('단계가 부르는 파일이 모두 있다', () => {
    const missing = called.filter((file) => !tests.includes(file) && !ciFiles.includes(file));
    expect(missing, '단계가 부르는 아래 파일이 없다. 파일 이름을 바꿨거나 지웠으면 단계도 함께 고친다').toEqual([]);
  });

  test('이 테스트와 실패를 숨기는 키 검사는 검증 워크플로마다 돈다', () => {
    const unguarded = Object.entries(workflows).flatMap(([file, workflow]) => {
      const runs = jobsOf(workflow).flatMap(([, job]) => stepsOf(job).map(({ run }) => run));
      return guards.filter((guard) => !runs.includes(guard)).map((guard) => `${file}: ${guard}`);
    });
    expect(
      unguarded,
      '아래 워크플로에 적힌 명령 그대로 한 줄로 된 단계를 둔다. ' +
        '한 워크플로의 job이 없어지거나 건너뛰어도 다른 워크플로가 알리려면 두 검사가 모두에서 돌아야 한다',
    ).toEqual([]);
  });

  const [table = {}] = readResources(join(repo, toolStepsFile));
  const expected = new Map(
    Object.entries(table).flatMap(([file, jobs]) =>
      Object.entries(fields(jobs) ?? {}).map(([id, job]) => [`${file} ${id}`, job] as const),
    ),
  );
  const actual = new Map(
    Object.entries(workflows).flatMap(([file, workflow]) =>
      jobsOf(workflow).map(([id, job]) => [`${file} ${id}`, toolJob(workflow, job)] as const),
    ),
  );

  test('검증 워크플로의 job이 표에 적은 것과 같다', () => {
    expect(
      [...actual.keys()].sort(),
      `검증 워크플로의 job(+)이 ${toolStepsFile}(-)과 다르다. 의도한 변경이면 표에서도 job을 더하거나 뺀다. ` +
        '워크플로가 통째로 빠져 보이면 필터 없는 on.pull_request도, main의 모든 커밋에 도는 on.push도 없다',
    ).toEqual([...expected.keys()].sort());
  });

  test.each([...expected.keys()])('%s job에서 scripts의 파일만 부르는 단계를 뺀 나머지가 표와 같다', (name) => {
    expect(
      actual.get(name),
      `${name} job(+)이 ${toolStepsFile}(-)과 다르다. 의도한 변경이면 표에도 같은 내용을 같은 순서로 적는다. ` +
        'uses는 @ 뒤 버전을 빼고, env는 워크플로와 job이 주는 이름만 적는다(표현식이면 워크플로에서 이름마다 나눠 적는다). ' +
        'scripts의 파일만 부르는 단계는 env 없이 한 줄로 적으면 표에 없어도 된다',
    ).toEqual(fields(expected.get(name)));
  });
});
