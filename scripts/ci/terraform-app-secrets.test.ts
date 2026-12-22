import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { startFakeAws } from '../fake-aws.ts';

const aws = startFakeAws();
afterAll(() => aws.stop());

let state = '';
beforeAll(async () => {
  const terraform = Bun.spawn(['terraform', 'test', '-json', '-verbose', '-test-directory=tests/with-fake-aws'], {
    cwd: join(import.meta.dir, '../../deploy/terraform'),
    env: { ...process.env, AWS_ENDPOINT_URL: aws.url },
    stdout: 'pipe',
  });
  state = await new Response(terraform.stdout).text();
  if ((await terraform.exited) === 0) return;
  const errors = state.split('\n').filter((line) => line.includes('"@level":"error"'));
  throw new Error(errors.join('\n'));
}, 300_000);

const token = (length: number) => expect.stringMatching(new RegExp(`^[0-9A-Za-z]{${length}}$`));
const passwordOf = (url: string): string => new URL(url).password;
const written = (name: string) => aws.writesTo(`tooday/production/${name}`);
const appSecret = (): Record<string, string> => JSON.parse(written('bff')[0] ?? '{}');

describe('Terraform이 만드는 앱의 비밀', () => {
  test('네 값을 한 번 쓰고, 두 주소의 계정과 위치는 정한 것과 같다', () => {
    const { DATABASE_URL = '', REDIS_URL = '', ...keys } = appSecret();
    expect(written('bff')).toHaveLength(1);
    expect(DATABASE_URL.replace(passwordOf(DATABASE_URL), '<비밀번호>')).toBe(
      'postgres://tooday_app_1:<비밀번호>@db.example.com:5432/tooday?sslmode=verify-full',
    );
    expect(REDIS_URL.replace(passwordOf(REDIS_URL), '<토큰>')).toBe('rediss://:<토큰>@redis.example.com:6379');
    expect([passwordOf(DATABASE_URL), passwordOf(REDIS_URL)]).toEqual([token(32), token(32)]);
    expect(keys).toEqual({ BFF_JWT_SECRET: token(64), BFF_EMAIL_HASH_SECRET: token(64) });
    expect(new Set([passwordOf(DATABASE_URL), passwordOf(REDIS_URL), ...Object.values(keys)]).size).toBe(4);
  });

  test('토큰을 쓴 뒤나 Redis를 만든 뒤에 apply가 끊겨도, 앱의 비밀에는 Redis가 받은 토큰이 들어간다', () => {
    expect(passwordOf(appSecret().REDIS_URL ?? '')).toBe(aws.redisTokens[0] ?? '없음');
  });

  test('버전을 올리면 새 토큰을 비밀과 Redis에 함께 쓰고, 앱의 비밀은 그대로 둔다', () => {
    expect(aws.redisTokens).toEqual([token(32), token(32)]);
    expect(new Set(aws.redisTokens).size).toBe(2);
    expect(written('redis-auth')).toEqual(aws.redisTokens);
    expect(written('bff')).toHaveLength(1);
  });

  test('소유자의 비밀에는 소유자 계정의 주소 하나만 있다', () => {
    expect(written('bff-migrate').map((value) => JSON.parse(value))).toEqual([
      { DATABASE_URL: 'postgres://tooday:owner-password-from-test@db.example.com:5432/tooday?sslmode=verify-full' },
    ]);
  });

  test('상태에는 소유자의 비밀번호만 남는다', () => {
    const { DATABASE_URL = '', REDIS_URL: _, ...keys } = appSecret();
    const generated = { app: passwordOf(DATABASE_URL), ...keys, redis: aws.redisTokens[0], rotatedRedis: aws.redisTokens[1] };
    const values = Object.entries({ ...generated, owner: 'owner-password-from-test' });
    expect(values.filter(([, value]) => value !== undefined && state.includes(value)).map(([name]) => name)).toEqual(['owner']);
  });
});
