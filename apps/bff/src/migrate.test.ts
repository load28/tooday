import { describe, expect, it } from 'bun:test';
import { LOG_FORMAT_INVALID } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';

async function runMigrate(env: Record<string, string>) {
  const { DATABASE_URL: _inheritedUrl, BFF_LOG_FORMAT: _inheritedFormat, ...base } = process.env;
  const child = Bun.spawn(['bun', 'src/migrate.ts'], {
    cwd: `${import.meta.dir}/..`,
    env: { ...base, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, lines: `${stdout}${stderr}`.split('\n').filter(Boolean) };
}

describe('마이그레이션 진입점 — DB에 닿지 않을 때', () => {
  it('실패와 오류 message를 한 줄 남기고 1로 끝난다', async () => {
    const { exitCode, lines } = await runMigrate({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday',
    });

    expect(exitCode).toBe(1);
    expect(lines).toEqual(['[error] migrations_failed message=connect ECONNREFUSED 127.0.0.1:1']);
  });
});

describe('마이그레이션 진입점 — 로거를 만든 뒤 설정 오류', () => {
  it('프로덕션에서 DATABASE_URL이 없으면 process_fatal_error 한 줄을 남기고 1로 끝난다', async () => {
    const { exitCode, lines } = await runMigrate({ NODE_ENV: 'production' });

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).',
    });
  });
});

describe('마이그레이션 진입점 — 로그 형식', () => {
  it('BFF_LOG_FORMAT이 프로덕션 기본(JSON)보다 앞선다', async () => {
    const { exitCode, lines } = await runMigrate({ NODE_ENV: 'production', BFF_LOG_FORMAT: 'pretty' });

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(
      '[error] process_fatal_error origin=unhandledRejection message=DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다). stack=ConfigError:',
    );
  });
});

describe('마이그레이션 진입점 — 규칙 밖 NODE_ENV (T202)', () => {
  it.each([
    [{ NODE_ENV: 'production\n' }],
    [{ NODE_ENV: 'production\n', DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday' }],
  ])('%o는 DB에 붙기 전에 process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async (env) => {
    const { exitCode, lines } = await runMigrate(env);

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: NODE_ENV_INVALID,
    });
  });
});

describe('마이그레이션 진입점 — 규칙 밖 BFF_LOG_FORMAT (T205)', () => {
  it.each([
    [{ NODE_ENV: 'test', BFF_LOG_FORMAT: 'JSON' }],
    [{ NODE_ENV: 'production', DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday', BFF_LOG_FORMAT: 'json\n' }],
  ])('%o는 DB에 붙기 전에 process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async (env) => {
    const { exitCode, lines } = await runMigrate(env);

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: LOG_FORMAT_INVALID,
    });
  });
});
