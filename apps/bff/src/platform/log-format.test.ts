import { describe, expect, it } from 'bun:test';
import { ConfigError } from '#bff/platform/config-error';
import { LOG_FORMAT_INVALID, loadLogFormat, readLogFormat } from '#bff/platform/log-format';

const REJECTED = [
  '',
  '   ',
  'json\n',
  ' json',
  'json ',
  'pretty\t',
  'json\u00a0',
  '\ufeffjson',
  '\u200bjson',
  '\uff4a\uff53\uff4f\uff4e',
  'JSON',
  'Pretty',
  'yaml',
];

describe('readLogFormat·loadLogFormat (T205)', () => {
  it.each([
    [{}, 'pretty'],
    [{ NODE_ENV: 'development' }, 'pretty'],
    [{ NODE_ENV: 'test' }, 'pretty'],
    [{ NODE_ENV: 'production' }, 'json'],
    [{ NODE_ENV: 'production\n' }, 'json'],
    [{ BFF_LOG_FORMAT: 'json' }, 'json'],
    [{ NODE_ENV: 'production', BFF_LOG_FORMAT: 'json' }, 'json'],
    [{ BFF_LOG_FORMAT: 'pretty' }, 'pretty'],
    [{ NODE_ENV: 'production', BFF_LOG_FORMAT: 'pretty' }, 'pretty'],
  ] as const)('%o → %s', (env, expected) => {
    expect(readLogFormat(env)).toBe(expected);
    expect(loadLogFormat(env)).toBe(expected);
  });

  it.each(REJECTED)('%p는 고쳐 읽지 않고 거부한다', (value) => {
    for (const nodeEnv of [undefined, 'development', 'production']) {
      const env = { NODE_ENV: nodeEnv, BFF_LOG_FORMAT: value };
      expect(readLogFormat(env)).toBeNull();
      expect(() => loadLogFormat(env)).toThrow(new ConfigError(LOG_FORMAT_INVALID));
    }
  });

  it('메시지는 env 이름과 허용 값만 말하고 받은 값은 넣지 않는다', () => {
    let caught: unknown = null;
    try {
      loadLogFormat({ BFF_LOG_FORMAT: 'yaml' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect(caught instanceof Error && caught.message).toStartWith('BFF_LOG_FORMAT');
    expect(caught instanceof Error && caught.message).not.toContain('yaml');
  });
});

describe('BFF_LOG_FORMAT을 읽는 곳은 log-format.ts뿐이다 (T205)', () => {
  const srcDir = `${import.meta.dir}/..`;
  const files = [...new Bun.Glob('**/*.ts').scanSync({ cwd: srcDir })];
  const pattern = /\bBFF_LOG_FORMAT\b/;

  it('훑는 범위에 log-format.ts가 있고, 그 파일에서는 패턴이 맞는다', async () => {
    expect(files).toContain('platform/log-format.ts');
    expect(pattern.test(await Bun.file(`${srcDir}/platform/log-format.ts`).text())).toBe(true);
  });

  it('테스트 파일과 log-format.ts를 뺀 src 파일에는 BFF_LOG_FORMAT 단어가 없다', async () => {
    const readers: string[] = [];
    for (const file of files) {
      if (file.endsWith('.test.ts') || file === 'platform/log-format.ts') continue;
      if (pattern.test(await Bun.file(`${srcDir}/${file}`).text())) readers.push(file);
    }
    expect(readers).toEqual([]);
  });
});
