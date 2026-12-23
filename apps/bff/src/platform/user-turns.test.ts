import { describe, expect, it } from 'bun:test';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { rejectionOf } from '#bff/platform/testing';
import { createUserTurns } from '#bff/platform/user-turns';

const serverBusy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);

describe('createUserTurns', () => {
  it('같은 사용자는 온 순서대로 하나씩, 다른 사용자는 기다리지 않고 쓴다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const started: string[] = [];
    const write = (name: string, until?: Promise<void>) => async () => {
      started.push(name);
      await until;
      return name;
    };
    const all = [
      turns.run('a', write('a1', opened)),
      turns.run('a', write('a2')),
      turns.run('a', write('a3')),
      turns.run('b', write('b1')),
    ];
    await Bun.sleep(0);
    expect(started).toEqual(['a1', 'b1']);
    open();
    expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'b1']);
    expect(started).toEqual(['a1', 'b1', 'a2', 'a3']);
  });

  it('앞의 쓰기가 끝난 뒤에 온 쓰기도 지금 도는 쓰기를 기다린다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const first = turns.run('a', async () => 'a1');
    const second = turns.run('a', () => opened);
    expect(await first).toBe('a1');
    let started = false;
    const third = turns.run('a', async () => {
      started = true;
    });
    await Bun.sleep(0);
    expect(started).toBe(false);
    open();
    await Promise.all([second, third]);
    expect(started).toBe(true);
  });

  it('시작하자마자 던진 쓰기가 섞여도 한 사용자의 둘이 함께 돌지 않는다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const throwing = () => {
      throw new Error('boom');
    };
    const first = turns.run('a', async () => 'a1');
    const failed = Promise.allSettled([turns.run('a', throwing), turns.run('a', throwing)]);
    await first;
    const running = turns.run('a', () => opened);
    await failed;
    let started = false;
    const last = turns.run('a', async () => {
      started = true;
    });
    await Bun.sleep(0);
    expect(started).toBe(false);
    open();
    await Promise.all([running, last]);
    expect(started).toBe(true);
    expect(turns.userCount).toBe(0);
  });

  it('차례를 maxWaitMs까지 얻지 못하면 SERVER_BUSY이고 쓰기를 시작하지 않는다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 20 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const first = turns.run('a', () => opened);
    let started = false;
    const late = turns.run('a', async () => {
      started = true;
    });
    expect(await rejectionOf(late)).toEqual(serverBusy);
    open();
    await first;
    expect(await turns.run('a', async () => 'next')).toBe('next');
    expect(started).toBe(false);
  });

  it('쓰기가 실패하면 그 오류를 그대로 던지고 다음 차례로 넘어간다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const failure = new Error('boom');
    const failed = rejectionOf(turns.run('a', () => Promise.reject(failure)));
    const next = turns.run('a', async () => 'next');
    expect(await failed).toBe(failure);
    expect(await next).toBe('next');
  });

  it('쓰기가 모두 끝난 사용자의 줄은 남기지 않는다', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const writes = [turns.run('a', () => opened), turns.run('a', async () => {}), turns.run('b', async () => {})];
    expect(turns.userCount).toBe(2);
    open();
    await Promise.all(writes);
    expect(turns.userCount).toBe(0);
  });

  it('concurrency만큼은 함께 돌고, 넘는 것은 하나가 끝날 때마다 하나씩 시작한다 (T289)', async () => {
    const turns = createUserTurns({ concurrency: 2, maxWaitMs: 1_000 });
    const gates = Array.from({ length: 4 }, () => Promise.withResolvers<void>());
    const started: number[] = [];
    const all = gates.map(({ promise }, index) =>
      turns.run('a', () => {
        started.push(index);
        return promise;
      }),
    );
    await Bun.sleep(0);
    expect(started).toEqual([0, 1]);
    gates[1]?.resolve();
    await all[1];
    await Bun.sleep(0);
    expect(started).toEqual([0, 1, 2]);
    for (const { resolve } of gates) resolve();
    await Promise.all(all);
    expect(started).toEqual([0, 1, 2, 3]);
    expect(turns.userCount).toBe(0);
  });

  it('하나가 먼저 끝난 뒤에 온 것도 남은 하나와 합쳐 concurrency까지만 돈다 (T289)', async () => {
    const turns = createUserTurns({ concurrency: 2, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    let running = 0;
    let most = 0;
    const work = async () => {
      running += 1;
      most = Math.max(most, running);
      await opened;
      running -= 1;
    };
    const first = turns.run('a', async () => {});
    const rest = [turns.run('a', work)];
    await first;
    rest.push(turns.run('a', work), turns.run('a', work));
    await Bun.sleep(0);
    expect(most).toBe(2);
    open();
    await Promise.all(rest);
    expect(most).toBe(2);
  });

  it('차례를 기다리다 떠난 것은 그 까닭으로 끝나고 시작하지 않으며, 줄은 도는 것이 끝날 때까지 남는다 (T302)', async () => {
    const turns = createUserTurns({ concurrency: 1, maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const started: string[] = [];
    const work = (name: string) => async () => {
      started.push(name);
    };
    const running = turns.run('a', () => opened);
    const left = new AbortController();
    const abandoned = turns.run('a', work('abandoned'), left.signal);
    left.abort(new Error('떠남'));
    expect(await rejectionOf(abandoned)).toEqual(new Error('떠남'));
    const next = turns.run('a', work('next'));
    await Bun.sleep(0);
    expect(started).toEqual([]);
    open();
    await Promise.all([running, next]);
    expect(started).toEqual(['next']);
    expect(turns.userCount).toBe(0);
  });
});
