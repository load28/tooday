import { expect, it } from 'bun:test';
import { serializeAccessCookie, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import { testConfig } from '#bff/platform/config/testing';
import { COOKIE_LIFETIME_MS } from '#bff/platform/number-limits';

it('설정이 받는 가장 긴 수명까지 심고, 1초 넘으면 던진다 (T323)', () => {
  const cookies = (lifetimeMs: number) => {
    const config = testConfig({ accessTtlMs: lifetimeMs, refreshAbsoluteTtlMs: lifetimeMs });
    return [() => serializeAccessCookie({ config, token: 't' }), () => serializeRefreshCookie({ config, token: 't' })];
  };
  for (const serialize of cookies(COOKIE_LIFETIME_MS.value)) expect(serialize()).toContain('Max-Age=34560000');
  for (const serialize of cookies(COOKIE_LIFETIME_MS.value + 1000)) expect(serialize).toThrow('400 days');
});
