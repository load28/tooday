import { onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createAggregateReads } from '@/entities/task/aggregate-reads';

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  client.mount();
  onTestFinished(() => client.unmount());
  const reads = createAggregateReads(client, ['aggregate']);
  const server = { version: 0 };
  const pending: { period: string; signal: AbortSignal; answer(): Promise<void>; fail(): Promise<void> }[] = [];

  function request(period: string, signal: AbortSignal) {
    const seen = server.version;
    return new Promise<number>((resolve, reject) => {
      pending.push({
        period,
        signal,
        answer: async () => {
          resolve(seen);
          await settle();
        },
        fail: async () => {
          reject(new Error('503'));
          await settle();
        },
      });
    });
  }

  function watch(period: string, { onRead = () => {} } = {}) {
    const queryKey = ['aggregate', period];
    const observer = new QueryObserver(client, {
      queryKey,
      retry: false,
      queryFn: async ({ signal }) => {
        const answer = await reads.read(queryKey, signal, () => request(period, signal));
        onRead();
        return answer;
      },
    });
    const leave = observer.subscribe(() => {});
    return { shown: () => observer.getCurrentResult().data, status: () => observer.getCurrentResult().status, leave };
  }

  async function change() {
    server.version += 1;
    reads.invalidate();
    await settle();
  }

  const answerAll = async () => {
    await settle();
    for (let next = pending.shift(); next; next = pending.shift()) await next.answer();
  };

  return { watch, change, pending, answerAll };
}

it('한 기간을 읽는 중에 바뀌어도 읽지 않던 다른 기간은 바로 다시 읽는다', async () => {
  const { watch, change, pending, answerAll } = setup();
  const week = watch('7일');
  await answerAll();
  const month = watch('28일');
  await settle();
  await change();
  expect(pending.map(({ period }) => period)).toEqual(['28일', '7일']);
  await answerAll();
  expect([week.shown(), month.shown()]).toEqual([1, 1]);
});

it('더 읽는 동안 또 바뀌면 그것이 끝난 뒤 한 번 더 읽는다', async () => {
  const { watch, change, pending } = setup();
  const { shown } = watch('7일');
  await settle();
  for (const reads of [1, 2, 3]) {
    expect(pending).toHaveLength(reads);
    if (reads < 3) await change();
    await pending.at(-1)?.answer();
  }
  expect(shown()).toBe(2);
  expect(pending).toHaveLength(3);
});

it('떠난 화면의 읽기가 답 없이 남아 있어도 돌아온 화면은 뒤의 변경을 바로 다시 읽고, 떠난 읽기는 더 읽지 않는다', async () => {
  const { watch, change, pending, answerAll } = setup();
  const left = watch('7일');
  await answerAll();
  await change();
  await change();
  left.leave();
  const unanswered = pending.shift();
  expect(unanswered?.signal.aborted).toBe(true);
  const back = watch('7일');
  await answerAll();
  expect(back.shown()).toBe(2);
  await change();
  await answerAll();
  expect(back.shown()).toBe(3);
  await unanswered?.answer();
  expect(pending).toEqual([]);
});

it('처음 읽는 중에 바뀌면 그 읽기가 실패해도 오류를 보이지 않고 한 번 더 읽는다', async () => {
  const { watch, change, pending } = setup();
  const { shown, status } = watch('7일');
  await settle();
  await change();
  await pending[0]?.fail();
  expect([status(), pending.length]).toEqual(['pending', 2]);
  await pending[1]?.answer();
  expect(shown()).toBe(1);
});

it('처음 읽는 중에 바뀌지 않았으면 실패를 바로 알린다', async () => {
  const { watch, pending } = setup();
  const { status } = watch('7일');
  await settle();
  await pending[0]?.fail();
  expect([status(), pending.length]).toEqual(['error', 1]);
});

it('처음 읽은 답이 왔지만 캐시에 아직 적히지 않았을 때 바뀌어도 바뀐 값을 보여 준다', async () => {
  const { watch, change, pending, answerAll } = setup();
  const changeOnce = vi.fn().mockImplementationOnce(() => void change());
  const { shown } = watch('7일', { onRead: changeOnce });
  await settle();
  await pending.shift()?.answer();
  await answerAll();
  expect(shown()).toBe(1);
});

it('처음 읽는 중에 바뀌고 연결이 끊기면, 오류를 보이지 않고 기다렸다가 돌아올 때 읽는다', async () => {
  const { watch, change, pending, answerAll } = setup();
  const { shown, status } = watch('7일');
  await settle();
  await change();
  onlineManager.setOnline(false);
  await pending.shift()?.fail();
  expect([status(), pending.length]).toEqual(['pending', 0]);
  onlineManager.setOnline(true);
  await answerAll();
  expect(shown()).toBe(1);
});
