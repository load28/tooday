import { describe, expect, it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { ConfigError } from '#bff/platform/config-error';

const IOS = 'BFF_MIN_APP_VERSION_IOS';
const ANDROID = 'BFF_MIN_APP_VERSION_ANDROID';

const minimumsOf = (env: Record<string, string>) => loadConfig({ NODE_ENV: 'test', ...env }).minSupportedAppVersion;

function failureOf(env: Record<string, string>): unknown {
  try {
    minimumsOf(env);
  } catch (error) {
    return error;
  }
  return null;
}

describe('최소 앱 버전 설정 (T418)', () => {
  it('정하지 않은 플랫폼은 아무도 막지 않는 0.0.0이다', () => {
    expect(minimumsOf({})).toEqual({ ios: '0.0.0', android: '0.0.0' });
    expect(minimumsOf({ [IOS]: '', [ANDROID]: ' ' })).toEqual({ ios: '0.0.0', android: '0.0.0' });
    expect(minimumsOf({ [IOS]: '1.2.3' })).toEqual({ ios: '1.2.3', android: '0.0.0' });
    expect(minimumsOf({ [ANDROID]: '1.2.3' })).toEqual({ ios: '0.0.0', android: '1.2.3' });
  });

  it('플랫폼마다 자기 값을 읽는다', () => {
    expect(minimumsOf({ [IOS]: '10.0.0', [ANDROID]: '9.12.34567' })).toEqual({ ios: '10.0.0', android: '9.12.34567' });
  });

  for (const name of [IOS, ANDROID]) {
    for (const value of ['1.2', 'v1.2.3', '1.2.3-beta', '1.2.3.4', '1.2.123456', '1..3', '1.2.x']) {
      it(`${name}=${value}이면 이름만 알리고 기동하지 않는다`, () => {
        const failure = failureOf({ [name]: value });
        expect(failure).toBeInstanceOf(ConfigError);
        const { message } = failure as ConfigError;
        expect(message).toContain(name);
        expect(message).not.toContain(value);
      });
    }
  }
});
