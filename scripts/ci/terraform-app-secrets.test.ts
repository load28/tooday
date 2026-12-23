import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { startFakeAws } from '../fake-aws.ts';

type LogLine = { readonly '@level'?: string; readonly '@message'?: string; readonly diagnostic?: { readonly detail?: string } };

const linesOf = (output: string): readonly LogLine[] =>
  output
    .split('\n')
    .slice(0, -1)
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as LogLine);

const failureIn = (output: string): readonly string[] => {
  const lines = linesOf(output);
  const errors = lines.filter((line) => line['@level'] === 'error');
  return (errors.length > 0 ? errors : lines.slice(-1)).map((line) => `${line['@message']}\n${line.diagnostic?.detail ?? ''}`);
};

const runTerraformTest = async (awsUrl: string): Promise<string> => {
  const terraform = Bun.spawn(['terraform', 'test', '-json', '-verbose', '-test-directory=tests/with-fake-aws'], {
    cwd: join(import.meta.dir, '../../deploy/terraform'),
    env: { ...process.env, AWS_ENDPOINT_URL: awsUrl },
    stdout: 'pipe',
    timeout: 480_000,
    killSignal: 'SIGKILL',
  });
  const output = await new Response(terraform.stdout).text();
  const exitCode = await terraform.exited;
  if (exitCode === 0) return output;
  throw new Error([`terraform test가 ${terraform.signalCode ?? exitCode}로 끝났다`, ...failureIn(output)].join('\n\n'));
};

const aws = startFakeAws();
afterAll(() => aws.stop());
const states = await runTerraformTest(aws.url);

const token = (length: number) => expect.stringMatching(new RegExp(`^[0-9A-Za-z]{${length}}$`));
const passwordOf = (url: string): string => new URL(url).password;
const written = (name: string) => aws.writesTo(`tooday/production/${name}`);
const ownerUrls = () => written('bff-migrate').map((value): string => JSON.parse(value).DATABASE_URL);
const appSecret = (): Record<string, string> => JSON.parse(written('bff')[0] ?? '{}');

describe('Terraform이 만드는 앱과 소유자의 비밀', () => {
  test('네 값을 한 번 쓰고, 두 주소의 계정과 위치는 정한 것과 같다', () => {
    const { DATABASE_URL = '', REDIS_URL = '', ...keys } = appSecret();
    const passwords = [passwordOf(DATABASE_URL), passwordOf(REDIS_URL)] as const;
    expect(written('bff')).toHaveLength(1);
    expect(DATABASE_URL.replace(passwords[0], '<비밀번호>')).toBe(
      'postgres://tooday_app_1:<비밀번호>@db.example.com:5432/tooday?sslmode=verify-full',
    );
    expect(REDIS_URL.replace(passwords[1], '<토큰>')).toBe('rediss://:<토큰>@redis.example.com:6379');
    expect(passwords).toEqual([token(32), token(32)]);
    expect(keys).toEqual({ BFF_JWT_SECRET: token(64), BFF_EMAIL_HASH_SECRET: token(64) });
    expect(new Set([...passwords, ...Object.values(keys)]).size).toBe(4);
  });

  test('값을 쓴 뒤나 Redis와 DB를 만든 뒤에 apply가 끊겨도, 비밀에는 Redis와 DB가 받은 값이 들어간다', () => {
    expect(passwordOf(appSecret().REDIS_URL ?? '')).toBe(aws.redisTokens[0] ?? '없음');
    expect(passwordOf(ownerUrls()[0] ?? '')).toBe(aws.ownerPasswords[0] ?? '없음');
  });

  test('토큰의 번호를 올리면 Redis가 옛 토큰과 새 토큰을 함께 받고, 앱의 비밀은 그대로다', () => {
    expect(aws.redisTokens).toEqual([token(32), token(32)]);
    expect(new Set(aws.redisTokens).size).toBe(2);
    expect(written('redis-auth')).toEqual(aws.redisTokens);
    expect(written('bff')).toHaveLength(1);
  });

  test('소유자의 비밀에는 DB가 받은 비밀번호로 붙는 소유자 계정의 주소 하나만 있다', () => {
    expect(aws.ownerPasswords).toEqual([token(32), token(32)]);
    expect(new Set(aws.ownerPasswords).size).toBe(2);
    expect(written('db-owner')).toEqual(aws.ownerPasswords);
    expect(written('bff-migrate').map((value) => JSON.parse(value))).toEqual(
      aws.ownerPasswords.map((password) => ({
        DATABASE_URL: `postgres://tooday:${password}@db.example.com:5432/tooday?sslmode=verify-full`,
      })),
    );
  });

  test('첫 배포를 한 번에 apply해도 다섯 값이 서로 다르다', () => {
    const [bff = '{}'] = aws.writesTo('tooday/staging/bff');
    const { DATABASE_URL = '', REDIS_URL = '', ...keys } = JSON.parse(bff) as Record<string, string>;
    const owner = aws.writesTo('tooday/staging/db-owner');
    expect(new Set([passwordOf(DATABASE_URL), passwordOf(REDIS_URL), ...Object.values(keys), ...owner]).size).toBe(5);
  });

  test('상태에는 비밀이 하나도 남지 않는다', () => {
    const { DATABASE_URL = '', REDIS_URL: _, ...keys } = appSecret();
    const secrets = [passwordOf(DATABASE_URL), ...Object.values(keys), ...aws.redisTokens, ...aws.ownerPasswords];
    expect(new Set(secrets).size).toBe(7);
    expect(secrets.filter((value) => states.includes(value))).toEqual([]);
    expect(states).toContain('"db.example.com"');
  });
});
