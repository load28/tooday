import { describe, expect, test } from 'bun:test';
import { createReadiness } from '@bff/platform/readiness';

describe('createReadiness', () => {
  test('필수 점검이 모두 통과하면 준비됨', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }]);
    expect(await readiness.check()).toEqual({ ready: true, draining: false, checks: { database: 'ok' } });
  });

  test('필수 점검이 실패하면 준비 안 됨', async () => {
    const readiness = createReadiness([
      {
        name: 'database',
        required: true,
        run: async () => {
          throw new Error('down');
        },
      },
    ]);
    expect((await readiness.check()).ready).toBe(false);
  });

  test('선택 점검 실패는 준비 판단에 넣지 않고 본문에만 싣는다', async () => {
    const readiness = createReadiness([
      { name: 'database', required: true, run: async () => {} },
      {
        name: 'redis',
        required: false,
        run: async () => {
          throw new Error('down');
        },
      },
    ]);
    expect(await readiness.check()).toEqual({ ready: true, draining: false, checks: { database: 'ok', redis: 'fail' } });
  });

  test('응답이 없는 점검은 제한 시간 뒤 실패로 본다', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: () => new Promise(() => {}) }], 20);
    expect(await readiness.check()).toEqual({ ready: false, draining: false, checks: { database: 'fail' } });
  });

  test('종료 중이면 점검 없이 준비 안 됨', async () => {
    let ran = false;
    const readiness = createReadiness([
      {
        name: 'database',
        required: true,
        run: async () => {
          ran = true;
        },
      },
    ]);
    readiness.markDraining();
    expect(await readiness.check()).toEqual({ ready: false, draining: true, checks: {} });
    expect(ran).toBe(false);
  });
});
