import { describe, expect, it } from 'bun:test';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';

const seat = (connectionId: string = crypto.randomUUID(), leaseId: string = crypto.randomUUID()) => ({ connectionId, leaseId });
const limiterOf = (sseMaxConnectionsPerUser: number, sseMaxConnections = 100) =>
  new ConnectionLimiter({ sseMaxConnectionsPerUser, sseMaxConnections });

describe('ConnectionLimiter', () => {
  it('모두 합친 상한이 차면 다른 사용자도 거절하고, 하나가 떠나거나 닫히면 그만큼만 다시 받는다', () => {
    const limiter = limiterOf(2, 3);
    const a = limiter.tryAcquire('u1', seat());
    limiter.tryAcquire('u1', seat());
    expect(limiter.isFull).toBe(false);
    limiter.tryAcquire('u2', seat());
    expect(limiter.isFull).toBe(true);
    expect(limiter.tryAcquire('u3', seat())).toBeNull();
    a?.release();
    a?.release();
    expect(limiter.tryAcquire('u3', seat())).not.toBeNull();
    expect(limiter.tryAcquire('u4', seat())).toBeNull();
    limiter.closeAllForUser('u1');
    expect(limiter.tryAcquire('u4', seat())).not.toBeNull();
    expect(limiter.tryAcquire('u5', seat())).toBeNull();
  });

  it('잡기, 놓기, 두 번 놓기, 닫기, 이어받기가 어떻게 섞여도 가득 찼는지는 사용자마다 센 수의 합과 맞는다', () => {
    const MAX = 6;
    const limiter = limiterOf(3, MAX);
    const users = ['u1', 'u2', 'u3', 'u4'];
    const total = () => users.reduce((sum, user) => sum + limiter.count(user), 0);
    const leases: ReturnType<typeof limiter.tryAcquire>[] = [];
    let state = 1;
    const pick = <T>(items: readonly T[]) => {
      state = (state * 48_271) % 2_147_483_647;
      return items[state % items.length];
    };
    let fullTimes = 0;
    for (let turn = 0; turn < 2_000; turn += 1) {
      const user = pick(users) ?? '';
      const act = pick(['acquire', 'acquire', 'acquire', 'release', 'close', 'closeUser']);
      if (act === 'acquire') leases.push(limiter.tryAcquire(user, seat(pick(['a', 'b', 'c', 'd']))));
      if (act === 'release') pick(leases)?.release();
      if (act === 'close') pick(leases)?.close();
      if (act === 'closeUser') limiter.closeAllForUser(user);
      expect(total()).toBeLessThanOrEqual(MAX);
      expect(limiter.isFull).toBe(total() === MAX);
      if (limiter.isFull) fullTimes += 1;
    }
    expect(fullTimes).toBeGreaterThan(100);
    for (const user of users) limiter.closeAllForUser(user);
    expect(limiter.isFull).toBe(false);
    const arrivals = Array.from({ length: MAX + 1 }, (_, index) => limiter.tryAcquire(`new-${index}`, seat()));
    expect(arrivals.filter(Boolean)).toHaveLength(MAX);
  });

  it('차 있어도 같은 연결이 다시 오면 옛 자리를 이어받는다', () => {
    const limiter = limiterOf(2, 1);
    const aborted: string[] = [];
    limiter.tryAcquire('u1', seat('tab'))?.onClose(() => aborted.push('old'));
    expect(limiter.tryAcquire('u1', seat('tab'))).not.toBeNull();
    expect(aborted).toEqual(['old']);
    expect(limiter.tryAcquire('u1', seat('other'))).toBeNull();
  });

  it('키당 상한까지만 획득하고, 반환하면 다시 획득할 수 있다', () => {
    const limiter = limiterOf(2);
    const a = limiter.tryAcquire('u1', seat());
    const b = limiter.tryAcquire('u1', seat());
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(limiter.tryAcquire('u1', seat())).toBeNull();
    expect(limiter.tryAcquire('u2', seat())).not.toBeNull(); // 다른 사용자는 별도
    a?.release();
    expect(limiter.count('u1')).toBe(1);
    expect(limiter.tryAcquire('u1', seat())).not.toBeNull();
  });

  it('release를 여러 번 불러도 한 번만 반영된다 (abort + finally 중복 경로)', () => {
    const limiter = limiterOf(5);
    const lease = limiter.tryAcquire('u1', seat());
    limiter.tryAcquire('u1', seat());
    lease?.release();
    lease?.release();
    lease?.release();
    expect(limiter.count('u1')).toBe(1);
  });

  it('closeAllForUser는 해당 사용자의 열린 연결만 abort하고 카운트를 정확히 한 번 되돌린다', () => {
    const limiter = limiterOf(5);
    const aborted: string[] = [];
    const a1 = limiter.tryAcquire('u1', seat());
    const a2 = limiter.tryAcquire('u1', seat());
    const a3 = limiter.tryAcquire('u1', seat());
    const b1 = limiter.tryAcquire('u2', seat());
    a1?.onClose(() => aborted.push('a1'));
    a2?.onClose(() => aborted.push('a2'));
    a3?.onClose(() => aborted.push('a3'));
    b1?.onClose(() => aborted.push('b1'));

    expect(limiter.closeAllForUser('u1')).toBe(3);
    expect(aborted.sort()).toEqual(['a1', 'a2', 'a3']);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.count('u2')).toBe(1);

    // abort 경로가 release를 다시 불러도 음수로 새지 않고, 다시 호출하면 0
    a1?.release();
    a2?.release();
    expect(limiter.closeAllForUser('u1')).toBe(0);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.count('u2')).toBe(1);

    // 슬롯이 비었으므로 다시 획득할 수 있다
    expect(limiter.tryAcquire('u1', seat())).not.toBeNull();
    b1?.release();
  });

  it('tryAcquire와 onClose 사이에 closeAllForUser가 해제하면, 늦게 온 onClose가 즉시 abort한다', () => {
    const limiter = limiterOf(5);
    const lease = limiter.tryAcquire('u1', seat());
    expect(lease).not.toBeNull();
    expect(limiter.closeAllForUser('u1')).toBe(1);
    expect(limiter.count('u1')).toBe(0);

    let aborted = false;
    lease?.onClose(() => {
      aborted = true;
    });
    expect(aborted).toBe(true);
    // 이미 해제된 lease의 abort가 카운트를 다시 건드리지 않는다
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.tryAcquire('u1', seat())).not.toBeNull();
  });

  it('abort가 등록되지 않은 연결도 closeAllForUser가 카운트만은 되돌린다', () => {
    const limiter = limiterOf(2);
    limiter.tryAcquire('u1', seat());
    limiter.tryAcquire('u1', seat());
    expect(limiter.closeAllForUser('u1')).toBe(2);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.tryAcquire('u1', seat())).not.toBeNull();
  });

  it('자리의 close는 그 연결만 중단하고 자리를 한 번 놓는다 (T388)', () => {
    const limiter = limiterOf(5);
    const aborted: string[] = [];
    const mine = limiter.tryAcquire('u1', seat());
    const other = limiter.tryAcquire('u1', seat());
    mine?.onClose(() => aborted.push('mine'));
    other?.onClose(() => aborted.push('other'));
    mine?.close();
    expect(limiter.count('u1')).toBe(1);
    mine?.release();
    expect(aborted).toEqual(['mine']);
    expect(limiter.count('u1')).toBe(1);
  });

  it('같은 연결 id로 다시 잡으면 앞의 연결을 닫고 그 자리를 이어받는다 (T382)', () => {
    const limiter = limiterOf(2);
    const closed: string[] = [];
    const open = (name: string, userId: string, connectionId: string) => {
      const lease = limiter.tryAcquire(userId, seat(connectionId));
      lease?.onClose(() => closed.push(name));
      return lease;
    };
    const first = open('앞', 'u1', 'tab');
    open('다른 탭', 'u1', 'other-tab');
    open('다른 사용자', 'u2', 'tab');
    const second = open('뒤', 'u1', 'tab');
    expect(second).not.toBeNull();
    expect(closed).toEqual(['앞']);
    expect([limiter.count('u1'), limiter.count('u2')]).toEqual([2, 1]);

    first?.release();
    expect(limiter.count('u1')).toBe(2);
    expect(open('셋째 탭', 'u1', 'third-tab')).toBeNull();
    second?.release();
    expect(limiter.count('u1')).toBe(1);
  });

  it('close는 그 임대의 연결만 닫고, 같은 연결 id로 이어받은 뒤의 연결은 두고 간다 (T382)', () => {
    const limiter = limiterOf(5);
    const closed: string[] = [];
    const open = (name: string, userId: string, connectionId: string) =>
      limiter.tryAcquire(userId, seat(connectionId, name))?.onClose(() => closed.push(name));
    open('다른 탭', 'u1', 'other-tab');
    open('앞', 'u1', 'tab');
    limiter.close('u2', '앞');
    limiter.close('nobody', '앞');
    expect(closed).toEqual([]);
    limiter.close('u1', '앞');
    expect(closed).toEqual(['앞']);
    expect(limiter.count('u1')).toBe(1);

    open('뒤', 'u1', 'tab');
    limiter.close('u1', '앞');
    expect(closed).toEqual(['앞']);
    expect(limiter.count('u1')).toBe(2);
  });

  function openConnections(userIds: readonly string[]) {
    const limiter = limiterOf(5, userIds.length + 1);
    const closed: string[] = [];
    const open = (userId: string) => {
      const lease = limiter.tryAcquire(userId, seat());
      lease?.onClose(() => closed.push(userId));
      return lease;
    };
    return { limiter, closed, open, leases: userIds.map(open) };
  }

  function recordedSleep(closed: readonly string[], onStep: (step: number) => void = () => {}) {
    const closedBefore: number[] = [];
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      closedBefore.push(closed.length);
      waits.push(ms);
      onStep(waits.length);
    };
    return { closedBefore, waits, sleep };
  }

  it('closeAll은 나누는 시간이 0이면 모든 사용자의 열린 연결을 기다리지 않고 닫는다 (T056)', async () => {
    const { limiter, closed } = openConnections(['u1', 'u1', 'u2']);
    const { waits, sleep } = recordedSleep(closed);
    const closing = limiter.closeAll({ spreadMs: 0, sleep });
    expect(closed).toEqual(['u1', 'u1', 'u2']);
    expect([limiter.count('u1'), limiter.count('u2')]).toEqual([0, 0]);
    expect(await closing).toBe(3);
    expect(waits).toEqual([]);
  });

  it('closeAll은 열린 연결을 나누는 시간에 고르게 나눠 닫는다 (T347)', async () => {
    const { limiter, closed } = openConnections(Array.from({ length: 10 }, (_, index) => `u${index % 4}`));
    const { closedBefore, waits, sleep } = recordedSleep(closed);
    expect(await limiter.closeAll({ spreadMs: 500, sleep })).toBe(10);
    expect(closedBefore).toEqual([2, 4, 6, 8]);
    expect(waits).toEqual([100, 100, 100, 100]);
    expect(closed).toHaveLength(10);
  });

  it.each([
    { connections: 11, spreadMs: 450, steps: [3, 3, 3, 2] },
    { connections: 151, spreadMs: 15_000, steps: [2, ...Array(149).fill(1)] },
    { connections: 299, spreadMs: 15_000, steps: [...Array(149).fill(2), 1] },
  ])('closeAll은 $connections 개를 $spreadMs ms에 나눠도 뒤로 몰리지 않는다', async ({ connections, spreadMs, steps }) => {
    const { limiter, closed } = openConnections(Array.from({ length: connections }, (_, index) => `u${index}`));
    const { closedBefore, sleep } = recordedSleep(closed);
    expect(await limiter.closeAll({ spreadMs, sleep })).toBe(connections);
    const closedAfter = [...closedBefore, connections];
    expect(closedAfter.map((count, step) => count - (closedAfter[step - 1] ?? 0))).toEqual([...steps]);
  });

  it.each([
    { connections: 0, steps: 0 },
    { connections: 1, steps: 0 },
    { connections: 3, steps: 2 },
  ])('closeAll은 연결이 $connections 개면 하나씩 닫고, 다 닫으면 더 기다리지 않는다', async ({ connections, steps }) => {
    const { limiter, closed } = openConnections(Array.from({ length: connections }, () => 'u1'));
    const { closedBefore, sleep } = recordedSleep(closed);
    expect(await limiter.closeAll({ spreadMs: 1_000, sleep })).toBe(connections);
    expect(closedBefore).toEqual([1, 2].slice(0, steps));
  });

  it('closeAll이 나눠 닫는 사이 스스로 끝난 연결은 세지 않고, 새로 열린 연결은 함께 닫는다', async () => {
    const { limiter, closed, leases, open } = openConnections(['u0', 'u1', 'u2', 'u3']);
    const { closedBefore, sleep } = recordedSleep(closed, (step) => {
      if (step !== 1) return;
      leases[3]?.release();
      open('late');
    });
    expect(await limiter.closeAll({ spreadMs: 200, sleep })).toBe(4);
    expect(closedBefore).toEqual([2]);
    expect(closed).toEqual(['u0', 'u1', 'u2', 'late']);
    expect(limiter.count('late')).toBe(0);
  });

  it('closeAll이 끝난 뒤 자리를 잡은 연결은 등록하자마자 중단한다', async () => {
    const { limiter, closed, open } = openConnections([]);
    await limiter.closeAll({ spreadMs: 0, sleep: async () => {} });
    const lease = open('late');
    expect(closed).toEqual(['late']);
    lease?.release();
    expect(limiter.count('late')).toBe(0);
  });

  it('closeAll은 나눠 닫는 사이 남은 연결이 모두 끊기면 더 기다리지 않는다', async () => {
    const { limiter, closed, leases } = openConnections(['u0', 'u1', 'u2', 'u3']);
    const { waits, sleep } = recordedSleep(closed, () => {
      for (const lease of leases) lease?.release();
    });
    expect(await limiter.closeAll({ spreadMs: 1_000, sleep })).toBe(1);
    expect(waits).toHaveLength(1);
  });
});
