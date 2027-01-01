import { describe, expect, test } from 'bun:test';
import { createReadiness } from '#bff/platform/readiness';
import { recordingLogger, silentLogger } from '#bff/platform/testing';

const silent = { logger: silentLogger };

describe('createReadiness', () => {
  test('필수 점검이 모두 통과하면 준비됨', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }], silent);
    expect(await readiness.check()).toEqual({ ready: true, draining: false, checks: { database: 'ok' } });
  });

  test('필수 점검이 실패하면 준비 안 됨', async () => {
    const readiness = createReadiness(
      [
        {
          name: 'database',
          required: true,
          run: async () => {
            throw new Error('down');
          },
        },
      ],
      silent,
    );
    expect((await readiness.check()).ready).toBe(false);
  });

  test('선택 점검 실패는 준비 판단에 넣지 않고 본문에만 싣는다', async () => {
    const readiness = createReadiness(
      [
        { name: 'database', required: true, run: async () => {} },
        {
          name: 'redis',
          required: false,
          run: async () => {
            throw new Error('down');
          },
        },
      ],
      silent,
    );
    expect(await readiness.check()).toEqual({ ready: true, draining: false, checks: { database: 'ok', redis: 'fail' } });
  });

  test('응답이 없는 점검은 제한 시간 뒤 실패로 본다', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: () => new Promise(() => {}) }], {
      ...silent,
      timeoutMs: 20,
    });
    expect(await readiness.check()).toEqual({ ready: false, draining: false, checks: { database: 'fail' } });
  });

  test('종료 중이면 점검 없이 준비 안 됨', async () => {
    let ran = false;
    const readiness = createReadiness(
      [
        {
          name: 'database',
          required: true,
          run: async () => {
            ran = true;
          },
        },
      ],
      silent,
    );
    readiness.markDraining();
    expect(await readiness.check()).toEqual({ ready: false, draining: true, checks: {} });
    expect(ran).toBe(false);
  });
});

describe('준비 점검이 실패한 까닭 (T343)', () => {
  const coded = (code: string, message: string) => Object.assign(new Error(message), { code });
  const refused = coded('ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.5:5432');
  const refusedElsewhere = coded('ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.6:5432');
  const starting = coded('57P03', 'the database system is starting up');

  function setup(timeoutMs?: number) {
    const { lines, logger } = recordingLogger();
    let answer: () => Promise<void> = async () => {};
    const readiness = createReadiness([{ name: 'database', required: true, run: () => answer() }], { logger, timeoutMs });
    const checkWith = (next: () => Promise<void>) => {
      answer = next;
      return readiness.check();
    };
    return { readiness, lines, checkWith };
  }
  const pass = async () => {};
  const fail = (error: unknown) => () => Promise.reject(error);
  const failed = (fields: Record<string, string>) => ({
    level: 'warn' as const,
    message: 'readiness_check_failed',
    fields: { check: 'database', ...fields },
  });
  const recovered = {
    level: 'info' as const,
    message: 'readiness_check_recovered',
    fields: { check: 'database', failedForMs: expect.any(Number) },
  };

  test('되는 동안은 아무것도 남기지 않는다', async () => {
    const { lines, checkWith } = setup();
    await checkWith(pass);
    await checkWith(pass);
    expect(lines).toEqual([]);
  });

  test('실패하기 시작할 때와 까닭이 바뀔 때만 남기고, 다시 되면 한 번 남긴다', async () => {
    const { lines, checkWith } = setup();
    const answers = [fail(refused), fail(refusedElsewhere), fail(starting), fail(refused), pass, pass];
    for (const answer of answers) await checkWith(answer);
    expect(lines).toEqual([
      failed({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 10.0.0.5:5432' }),
      failed({ code: '57P03', message: 'the database system is starting up' }),
      recovered,
    ]);
  });

  test('다시 실패하면 같은 까닭도 새로 남기고, 안 된 시간은 처음 실패부터 잰다', async () => {
    const { lines, checkWith } = setup();
    await checkWith(fail(refused));
    await Bun.sleep(30);
    await checkWith(fail(refused));
    await checkWith(pass);
    await checkWith(fail(refused));
    expect(lines).toEqual([
      failed({ code: 'ECONNREFUSED', message: refused.message }),
      recovered,
      failed({ code: 'ECONNREFUSED', message: refused.message }),
    ]);
    expect(lines[1]?.fields?.failedForMs).toBeGreaterThanOrEqual(29);
    expect(lines[1]?.fields?.failedForMs).toBeLessThan(5_000);
  });

  test('두 까닭이 번갈아 나와도 까닭마다 한 줄이다', async () => {
    const { lines, checkWith } = setup();
    for (let turn = 0; turn < 5; turn += 1) {
      await checkWith(fail(refused));
      await checkWith(fail(starting));
    }
    expect(lines.map(({ fields }) => fields?.code)).toEqual(['ECONNREFUSED', '57P03']);
  });

  test('도는 점검에 겹쳐 온 점검은 그 점검의 실패를 함께 받고, 한 줄만 남긴다', async () => {
    const { lines, checkWith } = setup();
    const early = Promise.withResolvers<void>();
    const slow = checkWith(() => early.promise);
    const joined = checkWith(pass);
    early.reject(refused);
    expect((await slow).ready).toBe(false);
    expect((await joined).ready).toBe(false);
    expect((await checkWith(pass)).ready).toBe(true);
    expect(lines).toEqual([failed({ code: 'ECONNREFUSED', message: refused.message }), recovered]);
  });

  test('겹쳐 온 점검이 함께 실패해도 한 줄이다', async () => {
    const { readiness, lines, checkWith } = setup();
    await Promise.all([checkWith(fail(refused)), readiness.check(), readiness.check()]);
    expect(lines).toEqual([failed({ code: 'ECONNREFUSED', message: refused.message })]);
  });

  test('제한 시간을 넘긴 것과, 문자열 코드가 없는 오류는 메시지로 남긴다', async () => {
    const { lines, checkWith } = setup(20);
    await checkWith(() => new Promise(() => {}));
    await checkWith(fail('문자열로 던짐'));
    expect(lines).toEqual([failed({ message: expect.stringContaining('timed out') }), failed({ message: '문자열로 던짐' })]);
  });

  test('제한 시간을 넘긴 점검에 늦게 온 답은 성공도 실패도 남기지 않는다', async () => {
    const { lines, checkWith } = setup(20);
    const [lateSuccess, lateFailure] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    await checkWith(() => lateSuccess.promise);
    await checkWith(() => lateFailure.promise);
    lateSuccess.resolve();
    lateFailure.reject(refused);
    await Bun.sleep(1);
    expect(lines).toEqual([failed({ message: expect.stringContaining('timed out') })]);
  });

  test('선택 점검이 실패해도 남기고, 점검마다 따로 센다', async () => {
    const { lines, logger } = recordingLogger();
    const readiness = createReadiness(
      [
        { name: 'database', required: true, run: fail(refused) },
        { name: 'redis', required: false, run: fail(refused) },
      ],
      { logger },
    );
    await readiness.check();
    expect(lines.map(({ fields }) => fields?.check)).toEqual(['database', 'redis']);
  });

  test('종료를 시작한 뒤에 끝난 점검의 실패는 남기지 않는다', async () => {
    const { readiness, lines, checkWith } = setup();
    const { promise, reject } = Promise.withResolvers<void>();
    const checked = checkWith(() => promise);
    readiness.markDraining();
    reject(refused);
    expect((await checked).ready).toBe(false);
    expect(lines).toEqual([]);
  });
});

describe('겹쳐 온 점검 (T408)', () => {
  function counted(answer: () => Promise<void>) {
    const item = {
      calls: 0,
      answer,
      run() {
        item.calls += 1;
        return item.answer();
      },
    };
    return item;
  }

  test('도는 점검이 있으면 새로 시작하지 않고, 겹쳐 온 점검 모두 그 결과를 받는다', async () => {
    const gate = Promise.withResolvers<void>();
    const database = counted(() => gate.promise);
    const readiness = createReadiness([{ name: 'database', required: true, run: () => database.run() }], silent);
    const reports = Array.from({ length: 100 }, () => readiness.check());
    gate.resolve();
    expect(await Promise.all(reports)).toEqual(
      Array.from({ length: 100 }, () => ({ ready: true, draining: false, checks: { database: 'ok' } })),
    );
    expect(database.calls).toBe(1);
  });

  test('점검이 끝난 뒤의 부름은 새로 돈다 — 실패 뒤에 되면 준비됨으로 돌아온다', async () => {
    const database = counted(() => Promise.reject(new Error('down')));
    const readiness = createReadiness([{ name: 'database', required: true, run: () => database.run() }], silent);
    expect((await readiness.check()).ready).toBe(false);
    database.answer = async () => {};
    expect((await readiness.check()).ready).toBe(true);
    expect(database.calls).toBe(2);
  });

  test('제한 시간을 넘기면 겹쳐 온 점검 모두 실패를 받고, 그 뒤의 부름은 새로 돈다', async () => {
    const database = counted(() => new Promise(() => {}));
    const readiness = createReadiness([{ name: 'database', required: true, run: () => database.run() }], {
      ...silent,
      timeoutMs: 20,
    });
    const reports = await Promise.all([readiness.check(), readiness.check(), readiness.check()]);
    expect(reports.map(({ checks }) => checks.database)).toEqual(['fail', 'fail', 'fail']);
    expect(database.calls).toBe(1);
    database.answer = async () => {};
    expect((await readiness.check()).ready).toBe(true);
    expect(database.calls).toBe(2);
  });

  test('점검마다 따로 함께 쓴다 — 한 점검이 도는 동안 끝난 다른 점검은 새로 돈다', async () => {
    const [databaseGate, redisGate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const database = counted(() => databaseGate.promise);
    const redis = counted(() => redisGate.promise);
    const readiness = createReadiness(
      [
        { name: 'database', required: true, run: () => database.run() },
        { name: 'redis', required: false, run: () => redis.run() },
      ],
      silent,
    );
    const reports = [readiness.check(), readiness.check()];
    expect([database.calls, redis.calls]).toEqual([1, 1]);
    redisGate.resolve();
    await Bun.sleep(1);
    reports.push(readiness.check());
    expect([database.calls, redis.calls]).toEqual([1, 2]);
    databaseGate.resolve();
    expect(await Promise.all(reports)).toEqual(
      Array.from({ length: 3 }, () => ({ ready: true, draining: false, checks: { database: 'ok', redis: 'ok' } })),
    );
  });

  test('종료 중이면 도는 점검을 기다리지 않고 바로 준비 안 됨', async () => {
    const gate = Promise.withResolvers<void>();
    const readiness = createReadiness([{ name: 'database', required: true, run: () => gate.promise }], silent);
    const running = readiness.check();
    readiness.markDraining();
    expect(await readiness.check()).toEqual({ ready: false, draining: true, checks: {} });
    gate.resolve();
    expect((await running).checks).toEqual({ database: 'ok' });
  });
});
