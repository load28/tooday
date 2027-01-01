import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-pr-workflow-keys.ts');
const repo = join(import.meta.dir, '../..');
const workflowsDir = join(repo, '.github/workflows');
const workDir = mkdtempSync(join(tmpdir(), 'pr-workflow-keys-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

type Fields = Record<string, unknown>;
const step = (extra: Fields = {}): Fields => ({ name: 'Typecheck', run: 'bun run typecheck', ...extra });
const job = (extra: Fields = {}, steps: unknown = [step()]): Fields => ({
  name: 'Checks',
  'runs-on': 'ubuntu-latest',
  steps,
  ...extra,
});
const workflow = (jobs: unknown = { checks: job() }, extra: Fields = {}): Fields => ({
  name: 'Test',
  on: { pull_request: null, push: { branches: ['main'] } },
  defaults: { run: { shell: 'bash' } },
  jobs,
  ...extra,
});

let caseCount = 0;
const run = (files: Readonly<Record<string, string | Fields>>) => {
  caseCount += 1;
  const dir = join(workDir, `case-${caseCount}`);
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const result = Bun.spawnSync([process.execPath, script, dir]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString(), dir };
};
const runOne = (content: string | Fields) => run({ 'test.yml': content });
const errorsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error'));
const expectErrors = (result: { exitCode: number | null; stdout: string }, messages: readonly string[]) => {
  expect(result.exitCode).toBe(1);
  const errors = errorsOf(result.stdout);
  expect(errors).toHaveLength(messages.length);
  messages.forEach((message, index) => {
    expect(errors[index]).toContain(message);
  });
};

const shellError = (runLocation: string, value: string) =>
  `${runLocation}.shell: 정확히 "bash"여야 한다(지금: ${value}) — defaults.run 블록은 위 층의 블록을 통째로 대체하므로`;
const wrongShells: readonly (readonly [string, unknown, string])[] = [
  ['shell: null', null, 'null'],
  ['shell: 빈 문자열(러너가 빈 값을 버린다)', '', '""'],
  ['shell: 식(실행 때 정해진다)', '${{ inputs.shell }}', '"${{ inputs.shell }}"'],
  ['shell: bash {0}', 'bash {0}', '"bash {0}"'],
  ['shell: bash -e {0}', 'bash -e {0}', '"bash -e {0}"'],
  [
    'shell: bash --noprofile --norc -eo pipefail {0}',
    'bash --noprofile --norc -eo pipefail {0}',
    '"bash --noprofile --norc -eo pipefail {0}"',
  ],
  ['shell: sh', 'sh', '"sh"'],
  ['shell: Bash', 'Bash', '"Bash"'],
  ['shell: 끝 공백 "bash "', 'bash ', '"bash "'],
  ['shell: 앞 공백 " bash"', ' bash', '" bash"'],
  ['shell: pwsh', 'pwsh', '"pwsh"'],
  ['shell: [bash]', ['bash'], '["bash"]'],
  ['shell: true', true, 'true'],
];

describe('통과', () => {
  test('지금 저장소의 test.yml·security.yml·secrets.yml', () => {
    caseCount += 1;
    const dir = join(workDir, `case-${caseCount}`);
    mkdirSync(dir);
    for (const name of ['test.yml', 'security.yml', 'secrets.yml']) copyFileSync(join(workflowsDir, name), join(dir, name));
    const result = Bun.spawnSync([process.execPath, script, dir]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('검사한 워크플로 3개(secrets.yml, security.yml, test.yml)의 job 8개');
  });

  test.each([
    ['on이 문자열 pull_request', () => runOne(workflow(undefined, { on: 'pull_request' }))],
    ['on이 배열 [push, pull_request]', () => runOne(workflow(undefined, { on: ['push', 'pull_request'] }))],
    [
      'job defaults.run에 shell: bash와 working-directory',
      () => runOne(workflow({ tf: job({ defaults: { run: { shell: 'bash', 'working-directory': 'x' } } }) })),
    ],
    ['job defaults에 run이 없다', () => runOne(workflow({ tf: job({ defaults: {} }) }))],
    [
      '허용한 키를 모두 쓴다',
      () =>
        runOne({
          ...workflow({
            checks: job({ 'timeout-minutes': 10, env: { A: '1' }, services: { redis: { image: 'redis:7' } } }, [
              step({ 'working-directory': 'x', env: { B: '2' } }),
              { uses: 'actions/checkout@v4', with: { 'fetch-depth': 0 } },
            ]),
          }),
          permissions: { contents: 'read' },
          concurrency: { group: 'g', 'cancel-in-progress': true },
          env: { C: '3' },
        }),
    ],
    ['.yaml 확장자', () => run({ 'test.yaml': workflow() })],
    ['워크플로가 아닌 파일은 읽지 않는다', () => run({ 'test.yml': workflow(), 'README.md': '- not: [yaml', 'notes.txt': '{' })],
    [
      'main 브랜치 push로만 도는 워크플로는 실패를 숨기는 키가 있어도 검사하지 않는다(images.yml 모양)',
      () =>
        run({
          'test.yml': workflow(),
          'images.yml': workflow(
            {
              build: job({ if: "github.ref == 'refs/heads/main'", strategy: { matrix: { app: ['web'] } } }),
              push: job({ needs: 'build', 'continue-on-error': true }, [step({ id: 'x', 'continue-on-error': true })]),
            },
            { on: { push: { branches: ['main'] } }, defaults: undefined },
          ),
        }),
    ],
  ])('%s', (_, result) => {
    const { exitCode, stdout } = result();
    expect(errorsOf(stdout)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test('통과 줄에 검사한 워크플로 이름·job 수·단계 수가 있다', () => {
    const { stdout } = run({
      'a.yml': workflow({ one: job(), two: job({}, [step(), step()]) }),
      'b.yaml': workflow(undefined, { on: 'merge_group' }),
      'c.yml': workflow(undefined, { on: { push: { branches: ['main'] }, workflow_dispatch: null } }),
    });
    expect(stdout).toContain(
      '검사한 워크플로 2개(a.yml, b.yaml)의 job 3개·단계 4개가 모두 허용 목록 안의 키만 쓰고 run 단계 기본 셸이 bash다. ' +
        '예약·수동 실행이나 main 브랜치 push로만 도는 워크플로 1개(c.yml)는 검사하지 않았다',
    );
  });
});

describe('단계 키는 허용 목록 밖이면 값과 무관하게 거부한다', () => {
  test.each([
    ['continue-on-error: true', 'continue-on-error', true, '실패해도 job·워크플로가 통과한다'],
    ['continue-on-error: false', 'continue-on-error', false, '실패해도 job·워크플로가 통과한다'],
    ['if: false', 'if', false, '건너뛴 job은 필수 검사에서도 성공'],
    ['if: always()', 'if', 'always()', '건너뛴 job은 필수 검사에서도 성공'],
    ['shell: bash(워크플로 defaults와 같은 값)', 'shell', 'bash', '-e 없이'],
    ['shell: bash {0}', 'shell', 'bash {0}', '-e 없이'],
    ['background: true', 'background', true, '다음 wait 단계로 미뤄진다'],
    ['id', 'id', 'typecheck', '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
    ['timeout-minutes', 'timeout-minutes', 5, '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
    ['모르는 키 foo', 'foo', 'bar', '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
    ['Object 원형의 이름 constructor', 'constructor', 'x', '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
    ['대소문자가 다른 If', 'If', false, '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
    ['대소문자가 다른 Continue-On-Error', 'Continue-On-Error', true, '허용 목록 밖 키는 실패 처리나 실행 여부를 바꿀 수 있다'],
  ])('%s', (_, key, value, reason) => {
    const result = runOne(workflow({ checks: job({}, [step(), step({ [key]: value })]) }));
    expectErrors(result, [`jobs.checks.steps[1](Typecheck): ${key}가 있다 — `]);
    expect(errorsOf(result.stdout)[0]).toContain(reason);
    expect(errorsOf(result.stdout)[0]).toContain('검사를 넓히는 변경이 먼저 필요하다');
    expect(errorsOf(result.stdout)[0]).toStartWith(`::error file=${join(result.dir, 'test.yml')}::`);
  });

  test('이름 없는 uses 단계는 uses 값으로 가리킨다', () => {
    const result = runOne(workflow({ checks: job({}, [{ uses: 'actions/checkout@v4', if: false }]) }));
    expectErrors(result, ['jobs.checks.steps[0](actions/checkout@v4): if가 있다']);
  });
});

describe('job 키는 허용 목록 밖이면 거부한다', () => {
  test.each([
    ['if', { if: false }, 'jobs.checks: if가 있다 — 조건이 거짓이면 건너뛰고'],
    ['continue-on-error', { 'continue-on-error': true }, 'jobs.checks: continue-on-error가 있다 — 이 단계나 job이 실패해도'],
    ['needs 문자열', { needs: 'build' }, 'jobs.checks: needs가 있다 — 앞 job이 실패하거나 건너뛰면'],
    ['needs 배열', { needs: ['build'] }, 'jobs.checks: needs가 있다 — 앞 job이 실패하거나 건너뛰면'],
    ['strategy', { strategy: { matrix: { os: ['ubuntu-latest'] } } }, 'jobs.checks: strategy가 있다 — matrix로 갈라진 job마다'],
    ['container', { container: 'node:22' }, 'jobs.checks: container가 있다 — 허용 목록 밖 키는'],
    ['defaults.run 다른 키', { defaults: { run: { shell: 'bash', foo: 'x' } } }, 'jobs.checks.defaults.run: foo가 있다'],
    ['defaults 다른 키', { defaults: { foo: { x: 1 } } }, 'jobs.checks.defaults: foo가 있다'],
    ['defaults가 객체가 아니다', { defaults: 'bash' }, 'jobs.checks.defaults: 객체여야 한다(지금: "bash")'],
    ['defaults.run이 객체가 아니다', { defaults: { run: null } }, 'jobs.checks.defaults.run: 객체여야 한다(지금: null)'],
  ])('%s', (_, extra, message) => {
    expectErrors(runOne(workflow({ checks: job(extra) })), [message]);
  });

  test('재사용 워크플로를 부르는 job은 uses와 steps 없음을 함께 알린다', () => {
    const { steps: _, ...caller } = job({ uses: './.github/workflows/reusable.yml' });
    expectErrors(runOne(workflow({ checks: caller })), [
      'jobs.checks: uses가 있다 — 재사용 워크플로를 부르면',
      'jobs.checks.steps: 배열이어야 한다(지금: undefined)',
    ]);
  });
});

describe('워크플로 최상위 키는 허용 목록 밖이면 거부한다', () => {
  test.each([
    ['run-name', { 'run-name': 'x' }, '워크플로: run-name가 있다'],
    ['대소문자가 다른 Defaults', { Defaults: { run: { shell: 'bash' } } }, '워크플로: Defaults가 있다'],
  ])('%s', (_, extra, message) => {
    expectErrors(runOne(workflow(undefined, extra)), [message]);
  });
});

describe('워크플로 defaults.run.shell은 정확히 bash여야 한다', () => {
  test('bash면 통과한다', () => {
    const { exitCode, stdout } = runOne(workflow(undefined, { defaults: { run: { shell: 'bash' } } }));
    expect(errorsOf(stdout)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ['defaults가 없다', undefined, shellError('defaults.run', 'undefined')],
    ['defaults: null', null, 'defaults: 객체여야 한다(지금: null)'],
    ['defaults가 문자열 bash', 'bash', 'defaults: 객체여야 한다(지금: "bash")'],
    ['defaults: {}(run이 없다)', {}, shellError('defaults.run', 'undefined')],
    ['run: null', { run: null }, 'defaults.run: 객체여야 한다(지금: null)'],
    ['run: {}(shell이 없다)', { run: {} }, shellError('defaults.run', 'undefined')],
    ...wrongShells.map(([label, shell, shown]) => [label, { run: { shell } }, shellError('defaults.run', shown)] as const),
  ])('%s', (_, defaults, message) => {
    const result = runOne(workflow(undefined, { defaults }));
    expectErrors(result, [message]);
    expect(errorsOf(result.stdout)[0]).toStartWith(`::error file=${join(result.dir, 'test.yml')}::`);
  });

  test.each([
    [
      'run.working-directory(shell: bash와 함께)',
      { run: { shell: 'bash', 'working-directory': 'x' } },
      ['defaults.run: working-directory가 있다'],
    ],
    [
      'run.working-directory(shell 없이)',
      { run: { 'working-directory': 'x' } },
      ['defaults.run: working-directory가 있다', shellError('defaults.run', 'undefined')],
    ],
    ['defaults 다른 키', { run: { shell: 'bash' }, foo: 1 }, ['defaults: foo가 있다']],
    ['run 다른 키', { run: { shell: 'bash', foo: 'x' } }, ['defaults.run: foo가 있다']],
  ])('허용 목록 밖: %s', (_, defaults, messages) => {
    expectErrors(runOne(workflow(undefined, { defaults })), messages);
  });

  test('워크플로마다 본다 — 둘째 워크플로에만 없다', () => {
    const result = run({ 'a.yml': workflow(), 'b.yml': workflow(undefined, { defaults: undefined }) });
    expectErrors(result, [shellError('defaults.run', 'undefined')]);
    expect(errorsOf(result.stdout)[0]).toStartWith(`::error file=${join(result.dir, 'b.yml')}::`);
  });

  test('main 브랜치 push로만 도는 워크플로는 defaults가 없어도 검사하지 않는다', () => {
    const { exitCode, stdout } = run({
      'test.yml': workflow(),
      'images.yml': workflow(undefined, { on: { push: { branches: ['main'] }, workflow_dispatch: null }, defaults: undefined }),
    });
    expect(errorsOf(stdout)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test('저장소 test.yml·security.yml·secrets.yml은 워크플로 최상위 defaults가 정확히 run.shell: bash 하나다', () => {
    for (const name of ['test.yml', 'security.yml', 'secrets.yml']) {
      const parsed = Bun.YAML.parse(readFileSync(join(workflowsDir, name), 'utf8')) as Fields;
      expect(parsed.defaults).toEqual({ run: { shell: 'bash' } });
    }
  });
});

describe('job defaults.run은 있으면 shell이 정확히 bash여야 한다(워크플로 블록을 통째로 대체한다)', () => {
  test.each([
    ['job에 defaults가 없다(워크플로 블록을 쓴다)', job()],
    ['job defaults: {}(run이 없어 대체하지 않는다)', job({ defaults: {} })],
    ['job defaults.run에 shell: bash만', job({ defaults: { run: { shell: 'bash' } } })],
    [
      'job defaults.run에 shell: bash와 working-directory',
      job({ defaults: { run: { shell: 'bash', 'working-directory': 'x' } } }),
    ],
  ])('통과: %s', (_, tf) => {
    const { exitCode, stdout } = runOne(workflow({ tf }));
    expect(errorsOf(stdout)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ['working-directory만 있다', { 'working-directory': 'x' }, 'undefined'],
    ['run: {}', {}, 'undefined'],
    ...wrongShells.map(([label, shell, shown]) => [label, { shell, 'working-directory': 'x' }, shown] as const),
  ])('%s', (_, run, shown) => {
    expectErrors(runOne(workflow({ tf: job({ defaults: { run } }) })), [shellError('jobs.tf.defaults.run', shown)]);
  });

  test('둘째 job만 shell이 없다', () => {
    const result = runOne(
      workflow({
        first: job({ defaults: { run: { shell: 'bash', 'working-directory': 'x' } } }),
        second: job({ defaults: { run: { 'working-directory': 'y' } } }),
      }),
    );
    expectErrors(result, [shellError('jobs.second.defaults.run', 'undefined')]);
  });

  test('저장소 test.yml의 terraform job은 defaults.run에 shell: bash를 둔다', () => {
    const parsed = Bun.YAML.parse(readFileSync(join(workflowsDir, 'test.yml'), 'utf8')) as {
      jobs: { terraform: { defaults: unknown } };
    };
    expect(parsed.jobs.terraform.defaults).toEqual({ run: { shell: 'bash', 'working-directory': 'deploy/terraform' } });
  });
});

describe('예외가 아닌 트리거가 하나라도 있으면 검사한다', () => {
  test.each([
    ['pull_request', { pull_request: null }],
    ['pull_request_target', { pull_request_target: { types: ['opened'] } }],
    ['merge_group', { merge_group: null }],
    ['pull_request_review', { pull_request_review: { types: ['submitted'] } }],
    ['pull_request_review_comment', { pull_request_review_comment: null }],
    ['모르는 이벤트 issues', { issues: null }],
    ['문자열 pull_request_target', 'pull_request_target'],
    ['문자열 push(필터 없음)', 'push'],
    ['배열 [push]', ['push']],
    ['배열 [schedule, push]', ['schedule', 'push']],
    ['push: null', { push: null }],
    ['push branches [main, release/*]', { push: { branches: ['main', 'release/*'] } }],
    ['push branches [main, dev]', { push: { branches: ['main', 'dev'] } }],
    ['push branches [ma*]', { push: { branches: ['ma*'] } }],
    ['push branches [!main]', { push: { branches: ['!main'] } }],
    ['push branches [Main]', { push: { branches: ['Main'] } }],
    ['push branches []', { push: { branches: [] } }],
    ['push branches 문자열 main', { push: { branches: 'main' } }],
    ['push branches [main] + tags', { push: { branches: ['main'], tags: ['v*'] } }],
    ['push branches-ignore', { push: { 'branches-ignore': ['dev'] } }],
    ['push paths만', { push: { paths: ['apps/**'] } }],
    ['schedule + 필터 없는 push', { schedule: [{ cron: '0 0 * * 1' }], push: null }],
    ['on이 없다', undefined],
  ])('%s', (_, on) => {
    expectErrors(runOne(workflow({ checks: job({ if: false }) }, { on })), ['jobs.checks: if가 있다']);
  });

  test.each([
    [
      '필터 없는 push(리뷰 실측)',
      'ci.yml',
      workflow({ checks: job({ if: false }, [step({ 'continue-on-error': true })]) }, { on: 'push' }),
      ['jobs.checks: if가 있다', 'jobs.checks.steps[0](Typecheck): continue-on-error가 있다'],
    ],
    [
      'pull_request_review(리뷰 실측)',
      'review.yml',
      workflow({ lint: job({ if: false }) }, { on: { pull_request_review: { types: ['submitted'] } } }),
      ['jobs.lint: if가 있다'],
    ],
  ])('저장소 test.yml 옆의 %s', (_, name, content, messages) => {
    expectErrors(run({ 'test.yml': readFileSync(join(workflowsDir, 'test.yml'), 'utf8'), [name]: content }), messages);
  });
});

describe('예약·수동 실행과 main 브랜치 push로만 돌면 검사하지 않는다', () => {
  test.each([
    ['push branches [main]', { push: { branches: ['main'] } }],
    ['push branches [main] + paths', { push: { branches: ['main'], paths: ['apps/**'] } }],
    ['push branches [main] + paths-ignore', { push: { branches: ['main'], 'paths-ignore': ['docs/**'] } }],
    ['push branches [main, main]', { push: { branches: ['main', 'main'] } }],
    ['schedule', { schedule: [{ cron: '0 0 * * 1' }] }],
    ['workflow_dispatch', { workflow_dispatch: null }],
    ['문자열 workflow_dispatch', 'workflow_dispatch'],
    ['배열 [schedule, workflow_dispatch]', ['schedule', 'workflow_dispatch']],
    ['셋 모두', { push: { branches: ['main'], paths: ['apps/**'] }, schedule: [{ cron: '0 0 * * 1' }], workflow_dispatch: null }],
  ])('%s', (_, on) => {
    const { exitCode, stdout } = run({
      'test.yml': workflow(),
      'other.yml': workflow({ checks: job({ if: false }, [step({ 'continue-on-error': true })]) }, { on }),
    });
    expect(errorsOf(stdout)).toEqual([]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('main 브랜치 push로만 도는 워크플로 1개(other.yml)는 검사하지 않았다');
  });
});

describe('형태', () => {
  test.each([
    ['jobs가 배열', () => runOne(workflow([job()])), ['jobs: 객체여야 한다']],
    [
      'jobs가 없다',
      () => runOne({ name: 'Test', on: 'pull_request', defaults: { run: { shell: 'bash' } } }),
      ['jobs: 객체여야 한다(지금: undefined)'],
    ],
    ['job이 null', () => runOne(workflow({ checks: null })), ['jobs.checks: 객체여야 한다(지금: null)']],
    ['steps가 객체', () => runOne(workflow({ checks: job({}, { a: step() }) })), ['jobs.checks.steps: 배열이어야 한다']],
    [
      '단계가 문자열',
      () => runOne(workflow({ checks: job({}, ['bun test']) })),
      ['jobs.checks.steps[0]: 객체여야 한다(지금: "bun test")'],
    ],
    [
      '문서가 둘',
      () => runOne(`${JSON.stringify(workflow())}\n---\n${JSON.stringify(workflow())}\n`),
      ['객체 문서가 정확히 하나여야 한다(지금: 2개)'],
    ],
    ['빈 파일', () => runOne(''), ['객체 문서가 정확히 하나여야 한다(지금: 0개)']],
    ['깨진 YAML', () => runOne('on: [pull_request\njobs: {'), ['YAML로 읽을 수 없다']],
    [
      '검사하지 않을 파일도 깨지면 거부한다',
      () => run({ 'test.yml': workflow(), 'images.yml': 'on: [push' }),
      ['YAML로 읽을 수 없다'],
    ],
    [
      '검사할 워크플로가 0개',
      () => runOne(workflow(undefined, { on: { schedule: [{ cron: '0 0 * * 1' }] } })),
      ['검사할 워크플로가 없다 — 모든 워크플로가 예약·수동 실행이나 main 브랜치 push로만 돈다'],
    ],
    ['워크플로 파일이 없다', () => run({ 'README.md': '# x' }), ['검사할 워크플로가 없다']],
  ])('%s', (_, result, messages) => {
    expectErrors(result(), messages);
  });

  test('인자가 없다', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expectErrors({ exitCode: result.exitCode, stdout: result.stdout.toString() }, ['경로를 인자로 준다']);
  });

  test('없는 디렉터리', () => {
    const result = Bun.spawnSync([process.execPath, script, join(workDir, 'missing')]);
    expectErrors({ exitCode: result.exitCode, stdout: result.stdout.toString() }, ['워크플로 디렉터리를 읽을 수 없다']);
  });
});

describe('오류를 모두 모아 한 번에 낸다', () => {
  test('둘째 워크플로만 나쁘다', () => {
    const result = run({ 'a.yml': workflow(), 'b.yml': workflow({ checks: job({ if: false }) }) });
    expectErrors(result, ['jobs.checks: if가 있다']);
    expect(errorsOf(result.stdout)[0]).toStartWith(`::error file=${join(result.dir, 'b.yml')}::`);
  });

  test('둘째 job만 나쁘다', () => {
    expectErrors(runOne(workflow({ first: job(), second: job({ needs: 'first' }) })), ['jobs.second: needs가 있다']);
  });

  test('셋째 단계만 나쁘다', () => {
    expectErrors(runOne(workflow({ checks: job({}, [step(), step(), step({ name: 'Biome', shell: 'bash {0}' })]) })), [
      'jobs.checks.steps[2](Biome): shell가 있다',
    ]);
  });

  test('나쁜 키 셋과 셸 없음이면 오류 줄 넷', () => {
    const result = runOne(
      workflow({ checks: job({ if: false }, [step({ 'continue-on-error': true })]) }, { 'run-name': 'x', defaults: undefined }),
    );
    expectErrors(result, [
      '워크플로: run-name가 있다',
      'defaults.run.shell: 정확히 "bash"여야 한다',
      'jobs.checks: if가 있다',
      'jobs.checks.steps[0](Typecheck): continue-on-error가 있다',
    ]);
  });
});

type Step = { name?: string; run?: string };
const checksSteps = (): Step[] => {
  const testWorkflow = Bun.YAML.parse(readFileSync(join(workflowsDir, 'test.yml'), 'utf8')) as {
    jobs: { checks: { steps: Step[] } };
  };
  return testWorkflow.jobs.checks.steps;
};

describe('CI 배선', () => {
  test('checks job은 저장소 워크플로 디렉터리를 검사하고, 그 앞에서 이 테스트를 돌린다', () => {
    const runs = checksSteps().map(({ run }) => run?.trim() ?? '');
    const checks = runs.flatMap((run, index) => (run.includes('scripts/ci/check-pr-workflow-keys.ts') ? [{ run, index }] : []));
    expect(checks).toEqual([{ run: 'bun scripts/ci/check-pr-workflow-keys.ts .github/workflows', index: expect.any(Number) }]);
    const tests = runs.indexOf('bun test ./scripts/ci/check-pr-workflow-keys.test.ts');
    expect(tests).toBeGreaterThanOrEqual(0);
    expect(tests).toBeLessThan(checks[0]?.index ?? -1);
  });

  test('저장소 워크플로 디렉터리는 통과하고 native-android.yml·native.yml·test.yml·security.yml·secrets.yml을 검사하며 images.yml·deploy-pages.yml만 뺀다', () => {
    const result = Bun.spawnSync([process.execPath, script, '.github/workflows'], { cwd: repo });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain(
      '검사한 워크플로 5개(native-android.yml, native.yml, secrets.yml, security.yml, test.yml)',
    );
    expect(result.stdout.toString()).toContain('워크플로 2개(deploy-pages.yml, images.yml)는 검사하지 않았다');
  });
});
