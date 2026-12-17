import { describe, expect, it } from 'bun:test';
import { ConfigError } from '#bff/platform/config-error';
import { isProductionLike, loadNodeEnv, NODE_ENV_INVALID, readNodeEnv } from '#bff/platform/node-env';

const REJECTED = [
  '',
  '   ',
  'production\n',
  ' production',
  'production ',
  'test\t',
  '\u00a0production',
  'production\u3000',
  '\ufeffproduction',
  '\u200bproduction',
  '\uff50roduction',
  'Production',
  'PRODUCTION',
  'Development',
  'prod',
  'staging',
];

describe('readNodeEnv·loadNodeEnv (T202)', () => {
  it.each([
    [{}, 'development'],
    [{ NODE_ENV: undefined }, 'development'],
    [{ NODE_ENV: 'production' }, 'production'],
    [{ NODE_ENV: 'development' }, 'development'],
    [{ NODE_ENV: 'test' }, 'test'],
  ] as const)('%o → %s', (env, expected) => {
    expect(readNodeEnv(env)).toBe(expected);
    expect(loadNodeEnv(env)).toBe(expected);
  });

  it.each(REJECTED)('%p는 고쳐 읽지 않고 거부한다', (value) => {
    expect(readNodeEnv({ NODE_ENV: value })).toBeNull();
    expect(() => loadNodeEnv({ NODE_ENV: value })).toThrow(new ConfigError(NODE_ENV_INVALID));
  });

  it('메시지는 env 이름과 허용 값만 말하고 받은 값은 넣지 않는다', () => {
    let caught: unknown = null;
    try {
      loadNodeEnv({ NODE_ENV: 'staging' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect(caught instanceof Error && caught.message).toStartWith('NODE_ENV');
    expect(caught instanceof Error && caught.message).not.toContain('staging');
  });
});

describe('isProductionLike — 던지지 않는 곳은 규칙 밖 값을 프로덕션으로 본다 (T202)', () => {
  it.each([
    [{ NODE_ENV: 'production' }, true],
    [{}, false],
    [{ NODE_ENV: 'development' }, false],
    [{ NODE_ENV: 'test' }, false],
  ] as const)('%o → %p', (env, expected) => {
    expect(isProductionLike(env)).toBe(expected);
  });

  it.each(REJECTED)('규칙 밖 %p → true', (value) => {
    expect(isProductionLike({ NODE_ENV: value })).toBe(true);
  });
});

describe('NODE_ENV를 읽는 곳은 node-env.ts뿐이다 (T202)', () => {
  const srcDir = `${import.meta.dir}/..`;
  const files = [...new Bun.Glob('**/*.ts').scanSync({ cwd: srcDir })];
  const pattern = /\bNODE_ENV\b/;

  it('훑는 범위에 node-env.ts가 있고, 그 파일에서는 패턴이 맞는다', async () => {
    expect(files).toContain('platform/node-env.ts');
    expect(pattern.test(await Bun.file(`${srcDir}/platform/node-env.ts`).text())).toBe(true);
  });

  it('테스트 파일과 node-env.ts를 뺀 src 파일에는 NODE_ENV 단어가 없다', async () => {
    const readers: string[] = [];
    for (const file of files) {
      if (file.endsWith('.test.ts') || file === 'platform/node-env.ts') continue;
      if (pattern.test(await Bun.file(`${srcDir}/${file}`).text())) readers.push(file);
    }
    expect(readers).toEqual([]);
  });
});
