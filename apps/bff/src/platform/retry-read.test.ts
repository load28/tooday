import { expect, it } from 'bun:test';
import { retryRead } from '#bff/platform/retry-read';
import { rejectionOf } from '#bff/platform/testing';

const WINDOW = { everyMs: 50, withinMs: 200 };

function readThat(answer: (asked: number) => Promise<string>) {
  const startedAt = performance.now();
  const askedAt: number[] = [];
  const read = () => {
    askedAt.push(performance.now() - startedAt);
    return answer(askedAt.length);
  };
  return { read, askedAt };
}

const fail = async (asked: number): Promise<string> => {
  throw new Error(`${asked}번째 실패`);
};

it('답을 받으면 더 묻지 않는다 (T293)', async () => {
  const { read, askedAt } = readThat((asked) => (asked < 3 ? fail(asked) : Promise.resolve('답')));
  expect(await retryRead(read, WINDOW)).toBe('답');
  expect(askedAt).toHaveLength(3);
});

it('바로 실패해도 간격을 지키고, 기간 안에서만 다시 묻고 마지막 오류를 던진다 (T293)', async () => {
  const { read, askedAt } = readThat(fail);
  expect(await rejectionOf(retryRead(read, WINDOW))).toHaveProperty('message', '4번째 실패');
  for (const [index, at] of askedAt.entries()) expect(at).toBeGreaterThanOrEqual(index * WINDOW.everyMs - 1);
});

it('간격보다 늦게 실패하면 더 기다리지 않고 묻는다 (T293)', async () => {
  const { read } = readThat(async (asked) => {
    await Bun.sleep(200);
    return fail(asked);
  });
  expect(await rejectionOf(retryRead(read, { everyMs: 100, withinMs: 500 }))).toHaveProperty('message', '3번째 실패');
});

it('기간이 지나서 실패하면 다시 묻지 않는다 (T293)', async () => {
  const { read } = readThat(async (asked) => {
    await Bun.sleep(WINDOW.withinMs);
    return fail(asked);
  });
  expect(await rejectionOf(retryRead(read, WINDOW))).toHaveProperty('message', '1번째 실패');
});
