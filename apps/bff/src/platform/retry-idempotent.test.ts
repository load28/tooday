import { afterEach, beforeEach, expect, it, jest } from 'bun:test';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { retryIdempotent } from '#bff/platform/retry-idempotent';

const WINDOW = { everyMs: 1_000, withinMs: 4_000 };

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

async function pass(ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 100) {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    jest.advanceTimersByTime(100);
  }
}

async function retried(read: (asked: number) => Promise<string>) {
  const startedAt = performance.now();
  const askedAt: number[] = [];
  const outcome = retryIdempotent(() => {
    askedAt.push(Math.round((performance.now() - startedAt) / 100) * 100);
    return read(askedAt.length);
  }, WINDOW).catch((error: Error) => error.message);
  await pass(10_000);
  return { askedAt, outcome: await outcome };
}

const failAfter = (ms: number) => async (asked: number) => {
  if (ms > 0) await Bun.sleep(ms);
  throw new Error(`${asked}번째 실패`);
};

it('답을 받으면 더 묻지 않는다 (T293)', async () => {
  const fail = failAfter(0);
  const answerThird = (asked: number) => (asked < 3 ? fail(asked) : Promise.resolve('답'));
  expect(await retried(answerThird)).toEqual({ askedAt: [0, 1_000, 2_000], outcome: '답' });
});

it('도메인 오류는 답이라 다시 묻지 않고 그대로 던진다 (T327)', async () => {
  const refusal = new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);
  expect(await retried(() => Promise.reject(refusal))).toEqual({ askedAt: [0], outcome: refusal.message });
});

const FAILURES = [
  { when: '바로 실패하면 간격마다', takesMs: 0, askedAt: [0, 1_000, 2_000, 3_000], outcome: '4번째 실패' },
  { when: '간격보다 늦게 실패하면 더 기다리지 않고', takesMs: 1_500, askedAt: [0, 1_500, 3_000], outcome: '3번째 실패' },
  { when: '기간이 지나서 실패하면 한 번만', takesMs: 4_500, askedAt: [0], outcome: '1번째 실패' },
];

it.each(FAILURES)('$when 묻고 마지막 오류를 던진다 (T293)', async ({ takesMs, askedAt, outcome }) => {
  expect(await retried(failAfter(takesMs))).toEqual({ askedAt, outcome });
});
