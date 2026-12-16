import { describe, expect, it } from 'bun:test';

const CHILD_TIMEOUT_MS = 10_000;
const TEST_TIMEOUT_MS = 20_000;

type ChildRun = { exitCode: number | null; output: string; lines: string[] };

async function runChild(body: string): Promise<ChildRun> {
  const child = Bun.spawn(
    [
      'bun',
      '-e',
      `
        import { exitOnFatalError } from '#bff/platform/fatal-errors';
        import { createLogger } from '#bff/platform/logging';
        exitOnFatalError({ logger: createLogger('json'), exit: (code) => process.exit(code) });
        const secret = Object.assign(new Error('conn lost'), { client: { host: 'db', password: 'S3CRET' } });
        ${body}
      `,
    ],
    { cwd: `${import.meta.dir}/../..`, stdout: 'pipe', stderr: 'pipe', timeout: CHILD_TIMEOUT_MS },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const output = `${stdout}${stderr}`;
  return { exitCode, output, lines: output.split('\n').filter(Boolean) };
}

function onlyRecord({ lines }: ChildRun): Record<string, unknown> {
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0] ?? '');
}

const KEEP_ALIVE = 'setInterval(() => {}, 1_000);';

describe('exitOnFatalError — 처리되지 않은 오류', () => {
  it.each([
    { name: '콜백에서 던짐', body: 'setTimeout(() => { throw secret; }, 10);', origin: 'uncaughtException' },
    {
      name: '처리되지 않은 거절',
      body: 'setTimeout(() => { Promise.reject(secret); }, 10);',
      origin: 'unhandledRejection',
    },
    {
      name: "EventEmitter 'error'에 리스너 없음",
      body: "import { EventEmitter } from 'node:events'; setTimeout(() => { new EventEmitter().emit('error', secret); }, 10);",
      origin: 'uncaughtException',
    },
  ])(
    '$name → process_fatal_error 한 줄(origin $origin), 오류 속성 없이 exit 1',
    async ({ body, origin }) => {
      const run = await runChild(`${body}\n${KEEP_ALIVE}`);

      expect(run.exitCode).toBe(1);
      const record = onlyRecord(run);
      expect(record).toMatchObject({
        level: 'error',
        message: 'process_fatal_error',
        origin,
        field_message: 'conn lost',
      });
      expect(String(record.stack)).toStartWith('Error: conn lost');
      expect(run.output).not.toContain('S3CRET');
      expect(run.output).not.toContain('password');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '모듈 평가 중(최상위 await 뒤) 던짐 → 한 줄, exit 1',
    async () => {
      const run = await runChild(`${KEEP_ALIVE}\nawait Promise.resolve();\nthrow secret;`);

      expect(run.exitCode).toBe(1);
      expect(onlyRecord(run)).toMatchObject({ message: 'process_fatal_error', field_message: 'conn lost' });
      expect(run.output).not.toContain('S3CRET');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '문자열로 못 바꾸는 값(폐기된 Proxy) → 처리기가 던지지 않고 exit 1, stack 없음',
    async () => {
      const run = await runChild(
        `const { proxy, revoke } = Proxy.revocable({}, {}); revoke();\nsetTimeout(() => { throw proxy; }, 10);\n${KEEP_ALIVE}`,
      );

      expect(run.exitCode).toBe(1);
      const record = onlyRecord(run);
      expect(record).toMatchObject({ message: 'process_fatal_error', field_message: '[unprintable object]' });
      expect(record).not.toHaveProperty('stack');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'Error가 아닌 값(문자열) 거절 → message는 그 값, stack 없음',
    async () => {
      const run = await runChild(`setTimeout(() => { Promise.reject('plain'); }, 10);\n${KEEP_ALIVE}`);

      expect(run.exitCode).toBe(1);
      const record = onlyRecord(run);
      expect(record).toMatchObject({ origin: 'unhandledRejection', field_message: 'plain' });
      expect(record).not.toHaveProperty('stack');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '같은 틱에 거절 둘을 만든 뒤 던짐 → 처리기에 먼저 닿는 던짐만 한 줄',
    async () => {
      const run = await runChild(
        `setTimeout(() => { Promise.reject(new Error('second')); Promise.reject(new Error('third')); throw secret; }, 10);\n${KEEP_ALIVE}`,
      );

      expect(run.exitCode).toBe(1);
      expect(onlyRecord(run)).toMatchObject({ origin: 'uncaughtException', field_message: 'conn lost' });
    },
    TEST_TIMEOUT_MS,
  );
});

describe('exitOnFatalError — 바뀌지 않는 쪽', () => {
  it(
    '정상 종료 → exit 0, 아무 줄도 없음',
    async () => {
      const run = await runChild('setTimeout(() => {}, 10);');

      expect(run.exitCode).toBe(0);
      expect(run.lines).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '처리된 거절 → exit 0, 아무 줄도 없음',
    async () => {
      const run = await runChild('setTimeout(() => { Promise.reject(secret).catch(() => {}); }, 10);');

      expect(run.exitCode).toBe(0);
      expect(run.lines).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
