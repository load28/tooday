import { describe, expect, it } from 'vitest';
import { createTaskRowActions } from '@/entities/task/row-actions';

function setup() {
  const actions = createTaskRowActions();
  function press(taskId: string) {
    const answer = Promise.withResolvers<void>();
    const done = actions.run(taskId, () => answer.promise);
    return {
      succeed: () => (answer.resolve(), done),
      fail: () => (answer.reject(new Error('저장 실패')), done),
    };
  }
  return { ...actions, press, shown: () => ({ running: [...actions.runs.get().keys()], failed: actions.hasFailed.get() }) };
}

describe('createTaskRowActions (T378)', () => {
  it('실패한 뒤 다른 업무가 성공해도 실패를 그대로 알린다', async () => {
    const { press, shown } = setup();
    const [a, b] = [press('a'), press('b')];
    expect(shown()).toEqual({ running: ['a', 'b'], failed: false });
    await a.fail();
    expect(shown()).toEqual({ running: ['b'], failed: true });
    await b.succeed();
    expect(shown()).toEqual({ running: [], failed: true });
  });

  it('다른 업무가 먼저 성공한 뒤의 실패도 알린다', async () => {
    const { press, shown } = setup();
    const [a, b] = [press('a'), press('b')];
    await b.succeed();
    await a.fail();
    expect(shown()).toEqual({ running: [], failed: true });
  });

  it('같은 업무를 다시 눌렀으면 앞 실행이 실패해도 알리지 않고, 나중 실행이 끝날 때까지 도는 중이다', async () => {
    const { press, shown } = setup();
    const [first, second] = [press('a'), press('a')];
    await first.fail();
    expect(shown()).toEqual({ running: ['a'], failed: false });
    await second.succeed();
    expect(shown()).toEqual({ running: [], failed: false });
  });

  it('같은 업무를 다시 누른 실행이 실패하면 알린다', async () => {
    const { press, shown } = setup();
    const [first, second] = [press('a'), press('a')];
    await first.succeed();
    await second.fail();
    expect(shown()).toEqual({ running: [], failed: true });
  });

  it('새로 누르거나 알림을 내리면 앞의 실패는 사라진다', async () => {
    const { press, shown, dismissFailure } = setup();
    await press('a').fail();
    const next = press('b');
    expect(shown().failed).toBe(false);
    await next.fail();
    dismissFailure();
    expect(shown()).toEqual({ running: [], failed: false });
  });

  it('요청을 보내기 전에 던져도 실패로 알리고 도는 중으로 남지 않는다', async () => {
    const { run, shown } = setup();
    await run('a', () => {
      throw new Error('보내기 전');
    });
    expect(shown()).toEqual({ running: [], failed: true });
  });
});
