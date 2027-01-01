import { describe, expect, it } from 'bun:test';
import { appConfigResponseSchema } from '@tooday/shared';
import { setup, signup, trpcPath, unwrapTrpcData } from '#bff/app.fixture';
import { createReadiness, type Readiness } from '#bff/platform/readiness';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { CACHE_DIRECTIVES_BY_PATH, PRIVATE_CACHE_CONTROL, serializePublicCacheControl } from '#bff/trpc/cache';

describe('health', () => {
  it('상태를 반환한다', async () => {
    const { app } = setup();
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('밖의 점검(deploy/terraform/api-health-check.tf)이 부르는 경로에 200으로 답하고, 찾는 문자열이 본문 앞 5,120바이트 안에 있다 (T404)', async () => {
    const { path, searchString } = await checkedByOutsideHealthCheck();
    const { app } = setup();
    const res = await app.request(path);
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5120))).toContain(searchString);
  });
});

describe('ready (T056)', () => {
  it('점검이 통과하면 200', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }], { logger: silentLogger });
    const { app } = setup({}, { readiness });
    const res = await app.request('/ready');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ ready: true, draining: false, checks: { database: 'ok' } });
  });

  it('종료 중이면 503 — liveness(/health)는 그대로 200', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }], { logger: silentLogger });
    const { app } = setup({}, { readiness });
    readiness.markDraining();
    expect((await app.request('/ready')).status).toBe(503);
    expect((await app.request('/health')).status).toBe(200);
  });
});

describe('처리되지 않은 오류 (onError)', () => {
  it('500으로 답하고 경로·오류 message·stack을 남긴다 — message에 오류 이름은 넣지 않는다', async () => {
    const { lines, logger } = recordingLogger();
    const failure = new TypeError('ready boom');
    const readiness: Readiness = { markDraining: () => {}, draining: false, check: () => Promise.reject(failure) };
    const { app } = setup({}, { logger, readiness });

    expect((await app.request('/ready')).status).toBe(500);
    expect(lines).toEqual([
      { level: 'error', message: 'unhandled_error', fields: { path: '/ready', message: 'ready boom', stack: failure.stack } },
    ]);
  });
});

describe('pub.appConfig의 최소 앱 버전 (T418)', () => {
  it('설정한 값을 플랫폼마다 그대로 답하고 나머지 칸은 그대로다', async () => {
    const { app } = setup({ minSupportedAppVersion: { ios: '2.3.4', android: '5.6.7' } });
    const res = await app.request(trpcPath('pub.appConfig'));
    expect(res.status).toBe(200);
    expect(await unwrapTrpcData({ res, schema: appConfigResponseSchema })).toEqual({
      version: '0.0.0',
      minSupportedAppVersion: { ios: '2.3.4', android: '5.6.7' },
      features: { projects: true, timeline: true },
    });
  });
});

describe('HTTP 캐시 정책', () => {
  it('pub.* 쿼리는 경로별 public Cache-Control을 받는다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('pub.appConfig'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(serializePublicCacheControl(CACHE_DIRECTIVES_BY_PATH['pub.appConfig']));
    const { version } = await unwrapTrpcData({ res, schema: appConfigResponseSchema });
    expect(version).toBeDefined();
  });

  it('pub 외 경로가 섞인 배치 요청은 캐시되지 않는다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const res = await app.request(`${trpcPath('pub.appConfig,auth.getCurrentUser')}?batch=1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('존재하지 않는 프로시저 에러 응답은 캐시되지 않는다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('pub.doesNotExist'));
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });
});

async function checkedByOutsideHealthCheck() {
  const check = await Bun.file(`${import.meta.dir}/../../../deploy/terraform/api-health-check.tf`).text();
  const stringArgument = (name: string): string => {
    const [, quoted] = new RegExp(`^\\s*${name}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")\\s*$`, 'm').exec(check) ?? [];
    const value: string = quoted ? JSON.parse(quoted) : '';
    if (!value) throw new Error(`api-health-check.tf에서 ${name}을 읽지 못했다`);
    return value;
  };
  return { path: stringArgument('resource_path'), searchString: stringArgument('search_string') };
}
