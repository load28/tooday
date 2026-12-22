import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { startFakeAws } from '../fake-aws.ts';

const aws = startFakeAws();
afterAll(() => aws.stop());

let output = '';
let created: Record<string, string[]> = {};

beforeAll(async () => {
  const child = Bun.spawn(['terraform', 'test', '-json', '-verbose', '-test-directory=tests/with-fake-aws'], {
    cwd: join(import.meta.dir, '../../deploy/terraform'),
    env: { ...process.env, AWS_ENDPOINT_URL: aws.url },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  output = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error(output);
  created = Object.fromEntries([...aws.writes].map(([name, values]) => [name, values]));
}, 300_000);

const alphanumeric = (length: number) => new RegExp(`^[0-9A-Za-z]{${length}}$`);
const only = (name: string): string => {
  const values = created[name] ?? [];
  expect(values).toHaveLength(1);
  return values[0] ?? '';
};

describe('Terraform이 만드는 비밀', () => {
  test('앱의 비밀은 네 값이고 주소의 계정과 위치가 정한 것과 같다', () => {
    const secret = JSON.parse(only('tooday/production/bff'));
    expect(Object.keys(secret).sort()).toEqual(['BFF_EMAIL_HASH_SECRET', 'BFF_JWT_SECRET', 'DATABASE_URL', 'REDIS_URL']);
    const database = new URL(secret.DATABASE_URL);
    const redis = new URL(secret.REDIS_URL);
    expect(secret.DATABASE_URL).toBe(`postgres://tooday_app_1:${database.password}@db.example.com:5432/tooday?sslmode=verify-full`);
    expect(secret.REDIS_URL).toBe(`rediss://:${redis.password}@redis.example.com:6379`);
    expect([database.password, redis.password]).toEqual([
      expect.stringMatching(alphanumeric(32)),
      expect.stringMatching(alphanumeric(32)),
    ]);
    expect(secret.BFF_JWT_SECRET).toMatch(alphanumeric(64));
    expect(secret.BFF_EMAIL_HASH_SECRET).toMatch(alphanumeric(64));
    expect(new Set([database.password, redis.password, secret.BFF_JWT_SECRET, secret.BFF_EMAIL_HASH_SECRET]).size).toBe(4);
  });

  test('ElastiCache가 받은 토큰이 앱의 주소에 든 것과 같다', () => {
    const { REDIS_URL } = JSON.parse(only('tooday/production/bff'));
    expect(aws.redisTokens).toEqual([new URL(REDIS_URL).password]);
  });

  test('계획과 상태에는 소유자의 비밀번호만 남는다', () => {
    const { BFF_JWT_SECRET, BFF_EMAIL_HASH_SECRET, DATABASE_URL, REDIS_URL } = JSON.parse(only('tooday/production/bff'));
    const owner = JSON.parse(only('tooday/production/bff-migrate'));
    const values = {
      jwt: BFF_JWT_SECRET,
      emailHash: BFF_EMAIL_HASH_SECRET,
      app: new URL(DATABASE_URL).password,
      redis: new URL(REDIS_URL).password,
      owner: new URL(owner.DATABASE_URL).password,
    };
    expect(Object.entries(values).flatMap(([name, value]) => (output.includes(value) ? [name] : []))).toEqual(['owner']);
  });
});
