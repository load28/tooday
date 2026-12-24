import { describe, expect, test } from 'bun:test';
import { ConfigError } from '#bff/platform/config-error';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';
import { DEFAULT_IDLE_TIMEOUT_SECONDS, loadRuntimeConfig } from '#bff/platform/runtime-config';

describe('loadRuntimeConfig', () => {
  test('기본값 — 유휴 75초, 개발은 drain 지연 없음', () => {
    expect(loadRuntimeConfig({})).toEqual({
      idleTimeoutSeconds: DEFAULT_IDLE_TIMEOUT_SECONDS,
      shutdownDrainDelayMs: 0,
      shutdownTimeoutMs: 20_000,
      shutdownSseSpreadMs: 0,
      migrateOnBoot: true,
      expectedReplicas: 1,
    });
  });

  test('프로덕션은 drain 지연 5초', () => {
    expect(loadRuntimeConfig({ NODE_ENV: 'production' }).shutdownDrainDelayMs).toBe(5_000);
  });

  test('프로덕션은 SSE를 15초에 나눠 닫고, 종료 대기 상한이 더 짧으면 그 값에 맞춘다 (T347)', () => {
    const spreadOf = (env: Record<string, string>) => loadRuntimeConfig({ NODE_ENV: 'production', ...env }).shutdownSseSpreadMs;
    expect(spreadOf({})).toBe(15_000);
    expect(spreadOf({ BFF_SHUTDOWN_TIMEOUT_MS: '9000' })).toBe(9_000);
    expect(spreadOf({ BFF_SHUTDOWN_SSE_SPREAD_MS: '20000' })).toBe(20_000);
  });

  test('SSE를 나눠 닫는 시간이 종료 대기 상한보다 길면 거절한다 (T347)', () => {
    const load = (spread: string) => () =>
      loadRuntimeConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '5000', BFF_SHUTDOWN_SSE_SPREAD_MS: spread });
    expect(load('5000')().shutdownSseSpreadMs).toBe(5_000);
    expect(load('5001')).toThrow(new ConfigError('BFF_SHUTDOWN_SSE_SPREAD_MS는 5000 이하여야 한다 (BFF_SHUTDOWN_TIMEOUT_MS).'));
  });

  test('프로덕션은 부팅 마이그레이션을 끈다 — 명시하면 켤 수 있다 (T057)', () => {
    expect(loadRuntimeConfig({ NODE_ENV: 'production' }).migrateOnBoot).toBe(false);
    expect(loadRuntimeConfig({ NODE_ENV: 'production', BFF_MIGRATE_ON_BOOT: 'true' }).migrateOnBoot).toBe(true);
  });

  test('유휴 제한은 Bun 상한 255초를 넘을 수 없다', () => {
    expect(() => loadRuntimeConfig({ BFF_IDLE_TIMEOUT_SECONDS: '300' })).toThrow(ConfigError);
  });

  test('숫자가 아니면 거절한다', () => {
    expect(() => loadRuntimeConfig({ BFF_SHUTDOWN_TIMEOUT_MS: 'soon' })).toThrow(ConfigError);
  });
});

describe('loadRuntimeConfig — NODE_ENV (T202)', () => {
  test('규칙 밖 값이면 기동하지 않는다', () => {
    expect(() => loadRuntimeConfig({ NODE_ENV: 'production\n' })).toThrow(new ConfigError(NODE_ENV_INVALID));
    expect(() => loadRuntimeConfig({ NODE_ENV: 'Production' })).toThrow(new ConfigError(NODE_ENV_INVALID));
  });
});
