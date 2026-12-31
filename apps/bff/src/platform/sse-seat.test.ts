import { describe, expect, it } from 'bun:test';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { takeSseSeat } from '#bff/platform/sse-seat';
import { RedisSseSlotStore } from '#bff/platform/sse-slots';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';

const MAX = 2;

async function cluster() {
  const redis = await testRedis();
  const answers: Promise<unknown>[] = [];
  let state: 'up' | 'down' | 'answer-lost' = 'up';
  async function ask(command: string, args: string[]) {
    if (state === 'down') throw new Error('redis down');
    const answer = await redis.send(command, args);
    if (state === 'answer-lost') throw new Error('redis answer lost');
    return answer;
  }
  const slots = new RedisSseSlotStore({
    send: (command: string, args: string[]) => {
      const answer = ask(command, args);
      answers.push(answer);
      return answer;
    },
  });

  async function settle() {
    do {
      await Promise.allSettled(answers.splice(0));
      await Bun.sleep(0);
    } while (answers.length > 0);
  }

  function pod() {
    const connections = new ConnectionLimiter({ sseMaxConnectionsPerUser: MAX + 1, sseMaxConnections: 100 });
    const takeovers = new InMemorySyncBroker({ logger: silentLogger });
    takeovers.onSeatTaken(({ userId, leaseId }) => connections.close(userId, leaseId));
    return {
      takeovers,
      count: () => connections.count('u1'),
      async open(connectionId: string) {
        const taken = await takeSseSeat({
          userId: 'u1',
          connectionId,
          maxPerUser: MAX,
          connections,
          slots,
          takeovers,
          logger: silentLogger,
        });
        if (!('seat' in taken)) return null;
        const stream = { ...taken.seat, isClosed: false };
        taken.seat.onClose(() => {
          stream.isClosed = true;
          taken.seat.release();
        });
        return stream;
      },
    };
  }

  return {
    pod,
    async forgetSeats() {
      await redis.send('FLUSHDB', []);
      await redis.send('SCRIPT', ['FLUSH']);
    },
    counted: async (): Promise<number> => Number(await redis.send('ZCARD', ['sse:u1'])),
    turn: (next: typeof state) => {
      state = next;
    },
    settle,
    async ping(...seats: ({ renew: () => void } | null)[]) {
      for (const seat of seats) {
        seat?.renew();
        await settle();
      }
    },
  };
}

describe.skipIf(!redisTestUrl)('산 연결은 핑마다 자기 자리를 다시 확인한다 (T388)', () => {
  it('저장소가 자리를 잃으면 다시 앉아, 새 연결이 합계 상한을 넘지 못한다', async () => {
    const { pod, forgetSeats, counted, ping } = await cluster();
    const [a, b] = [pod(), pod()];
    const streams = [await a.open('tab-1'), await b.open('tab-2')];
    await forgetSeats();
    await ping(...streams);
    expect(await counted()).toBe(2);
    expect(await a.open('tab-3')).toBeNull();
    expect(streams.map((stream) => stream?.isClosed)).toEqual([false, false]);
  });

  it('잃은 자리를 그사이 새 연결들이 채웠으면 닫혀, 산 연결과 센 자리가 같아진다', async () => {
    const { pod, forgetSeats, counted, ping } = await cluster();
    const [a, b] = [pod(), pod()];
    const before = [await a.open('tab-1'), await a.open('tab-2')];
    await forgetSeats();
    const after = [await b.open('tab-3'), await b.open('tab-4')];
    await ping(...before, ...after);
    expect([...before, ...after].map((stream) => stream?.isClosed)).toEqual([true, true, false, false]);
    expect([a.count(), b.count(), await counted()]).toEqual([0, 2, 2]);
  });

  it('빼앗겼다는 알림을 놓친 앞의 연결은 닫히고, 이어받은 연결의 자리는 남는다', async () => {
    const { pod, counted, ping } = await cluster();
    const [a, b] = [pod(), pod()];
    const before = await a.open('tab');
    const after = await b.open('tab');
    expect(before?.isClosed).toBe(false);
    await ping(before, after);
    expect([before?.isClosed, after?.isClosed]).toEqual([true, false]);
    expect([a.count(), b.count(), await counted()]).toEqual([0, 1, 1]);
  });

  it('자리를 이어받은 답을 잃어 알리지 못해도, 앞의 연결은 닫히고 뒤의 연결은 떠날 때 그 자리를 놓는다', async () => {
    const { pod, counted, turn, ping, settle } = await cluster();
    const [a, b] = [pod(), pod()];
    const before = await a.open('tab');
    turn('answer-lost');
    const after = await b.open('tab');
    turn('up');
    await ping(before);
    expect([before?.isClosed, after?.isClosed]).toEqual([true, false]);
    expect([a.count(), b.count(), await counted()]).toEqual([0, 1, 1]);
    after?.release();
    await settle();
    expect(await counted()).toBe(0);
  });

  it('자리를 확인하지 못하고 연 연결은 저장소가 돌아오면 앉고, 같은 연결의 앞자리를 이어받아 알린다', async () => {
    const { pod, counted, turn, ping } = await cluster();
    const [a, b] = [pod(), pod()];
    b.takeovers.onSeatTaken((seat) => a.takeovers.publishSeatTaken(seat));
    const before = await a.open('tab');
    turn('down');
    const after = await b.open('tab');
    expect(after?.isClosed).toBe(false);
    turn('up');
    await ping(after);
    expect([before?.isClosed, after?.isClosed]).toEqual([true, false]);
    expect([a.count(), b.count(), await counted()]).toEqual([0, 1, 1]);
  });

  it('저장소가 답하지 못하는 동안에는 아무것도 닫지 않는다', async () => {
    const { pod, turn, ping, counted, forgetSeats } = await cluster();
    const a = pod();
    const counting = await a.open('tab-1');
    turn('down');
    const uncounted = await a.open('tab-2');
    await ping(counting, uncounted, counting, uncounted);
    expect([counting?.isClosed, uncounted?.isClosed, a.count()]).toEqual([false, false, 2]);
    await forgetSeats();
    turn('up');
    await ping(counting, uncounted);
    expect(await counted()).toBe(2);
  });

  it('연장의 답을 기다리는 사이 떠나면, 비워진 저장소가 스크립트를 다시 받느라 늦어도 자리가 남지 않는다', async () => {
    const { pod, counted, forgetSeats, settle } = await cluster();
    const a = pod();
    const leaving = await a.open('tab-1');
    await forgetSeats();
    leaving?.renew();
    leaving?.release();
    await settle();
    expect([a.count(), await counted()]).toEqual([0, 0]);
  });

  it('떠난 연결은 다시 앉지 않는다', async () => {
    const { pod, counted, turn, ping } = await cluster();
    const a = pod();
    const counting = await a.open('tab-1');
    turn('down');
    const uncounted = await a.open('tab-2');
    turn('up');
    counting?.release();
    uncounted?.release();
    await ping(counting, uncounted);
    expect([a.count(), await counted()]).toEqual([0, 0]);
  });
});
