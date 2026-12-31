import { describe, expect, it } from 'bun:test';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { recordingLogger, silentLogger } from '#bff/platform/testing';

describe('InMemorySyncBroker 세션 폐기 (T052 A)', () => {
  it('publishSessionsRevoked는 등록된 리스너를 동기로 부르고, 해제 뒤에는 부르지 않는다', () => {
    const broker = new InMemorySyncBroker({ logger: silentLogger });
    const seen: string[] = [];
    const off = broker.onSessionsRevoked((userId) => seen.push(userId));
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
    off();
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
  });
});

describe('InMemorySyncBroker 전달 (T320)', () => {
  const failing = (message: string) => () => {
    throw new Error(message);
  };

  it.each([
    ['변경 신호', (broker: InMemorySyncBroker) => broker.notify('u1'), 'change'],
    ['폐기 알림', (broker: InMemorySyncBroker) => broker.publishSessionsRevoked('u1'), 'revoked:u1'],
    [
      '이어받은 자리 알림',
      (broker: InMemorySyncBroker) => broker.publishSeatTaken({ userId: 'u1', leaseId: 'l1' }),
      'seat-taken:u1:l1',
    ],
    [
      '미룬 신호',
      (broker: InMemorySyncBroker) => {
        for (const signal of broker.signalsForEachListener()) signal();
      },
      'change',
    ],
  ])('%s: 한 리스너가 던져도 나머지를 부르고, 던진 까닭을 경고로 남긴다', (_name, send, delivered) => {
    const { lines, logger } = recordingLogger();
    const broker = new InMemorySyncBroker({ logger });
    const seen: string[] = [];
    broker.subscribe('u1', failing('신호를 쓰지 못함'));
    broker.subscribe('u1', () => seen.push('change'));
    broker.onSessionsRevoked(failing('신호를 쓰지 못함'));
    broker.onSessionsRevoked((userId) => seen.push(`revoked:${userId}`));
    broker.onSeatTaken(failing('신호를 쓰지 못함'));
    broker.onSeatTaken(({ userId, leaseId }) => seen.push(`seat-taken:${userId}:${leaseId}`));

    send(broker);
    expect(seen).toEqual([delivered]);
    expect(lines).toEqual([
      { level: 'warn', message: 'sync_broker_listener_failed', fields: { message: '신호를 쓰지 못함', suppressed: 0 } },
    ]);
  });

  it('구독을 두 번 해제해도 그 사이 같은 사용자가 새로 건 구독은 신호를 받는다', () => {
    const broker = new InMemorySyncBroker({ logger: silentLogger });
    const seen: string[] = [];
    const leave = broker.subscribe('u1', () => seen.push('앞 연결'));
    leave();
    broker.subscribe('u1', () => seen.push('새 연결'));
    leave();
    broker.notify('u1');
    expect(seen).toEqual(['새 연결']);
  });

  it('신호를 전하는 사이 떠난 리스너는 그 신호까지 받고, 새로 온 리스너는 다음 신호부터 받는다', () => {
    const broker = new InMemorySyncBroker({ logger: silentLogger });
    const seen: string[] = [];
    const stopFirst = broker.subscribe('u1', () => {
      seen.push('첫째');
      stopFirst();
      stopSecond();
      broker.subscribe('u1', () => seen.push('새로 옴'));
    });
    const stopSecond = broker.subscribe('u1', () => seen.push('둘째'));

    broker.notify('u1');
    expect(seen).toEqual(['첫째', '둘째']);
    broker.notify('u1');
    expect(seen).toEqual(['첫째', '둘째', '새로 옴']);
  });

  it('미룬 신호는 그 사이 떠난 리스너에게 가지 않고, 다른 사용자에게도 하나씩 간다', () => {
    const broker = new InMemorySyncBroker({ logger: silentLogger });
    const seen: string[] = [];
    const leave = broker.subscribe('u1', () => seen.push('u1 떠남'));
    broker.subscribe('u1', () => seen.push('u1 남음'));
    broker.subscribe('u2', () => seen.push('u2'));

    const signals = broker.signalsForEachListener();
    expect(signals).toHaveLength(3);
    leave();
    for (const signal of signals) signal();
    expect(seen).toEqual(['u1 남음', 'u2']);
  });
});
