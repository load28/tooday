import { describe, expect, it } from 'bun:test';

async function runMigrate(databaseUrl: string) {
  const child = Bun.spawn(['bun', 'src/migrate.ts'], {
    cwd: `${import.meta.dir}/..`,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: databaseUrl },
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
    const { exitCode, lines } = await runMigrate('postgres://postgres:postgres@127.0.0.1:1/tooday');

    expect(exitCode).toBe(1);
    expect(lines).toEqual(['[error] migrations_failed message=connect ECONNREFUSED 127.0.0.1:1']);
  });
});
