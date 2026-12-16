import { describe, expect, it } from 'bun:test';

describe('BFF 진입점 — 기동 중 DB에 닿지 않을 때', () => {
  it('process_fatal_error 한 줄(JSON)만 남기고 1로 끝난다', async () => {
    const child = Bun.spawn([process.execPath, 'src/index.ts'], {
      cwd: `${import.meta.dir}/..`,
      env: {
        NODE_ENV: 'test',
        BFF_LOG_FORMAT: 'json',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday',
      },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    const records = `${stdout}${stderr}`
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    expect(exitCode).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'connect ECONNREFUSED 127.0.0.1:1',
    });
  }, 60_000);
});
