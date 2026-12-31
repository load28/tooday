import type { ConnectionLease, ConnectionLimiter } from '#bff/platform/connection-limiter';
import type { Logger } from '#bff/platform/logging';
import { errorMessage } from '#bff/platform/logging';
import type { SseSlot, SseSlotStore } from '#bff/platform/sse-slots';
import type { SeatTakeoverBus } from '#bff/platform/sync-broker';

export interface SseSeat extends Omit<ConnectionLease, 'close'> {
  renew: () => void;
}

export type SseSeatResult = { seat: SseSeat } | { fullScope: 'instance' | 'global' } | { podIsFull: true };

export interface TakeSseSeatInput {
  userId: string;
  connectionId: string;
  maxPerUser: number;
  connections: ConnectionLimiter;
  slots: SseSlotStore | null;
  takeovers: SeatTakeoverBus;
  logger: Logger;
}

export async function takeSseSeat({
  userId,
  connectionId,
  maxPerUser,
  connections,
  slots,
  takeovers,
  logger,
}: TakeSseSeatInput): Promise<SseSeatResult> {
  const slot: SseSlot = { userId, connectionId, leaseId: crypto.randomUUID() };
  // T051-A: 사용자당 동시 연결 상한(인스턴스 로컬). 강제 종료(closeAllForUser·종료)용 레지스트리도 겸한다.
  const lease = connections.tryAcquire(userId, slot);
  if (!lease) return connections.isFull ? { podIsFull: true } : { fullScope: 'instance' };
  if (!slots) return { seat: { ...lease, renew: () => {} } };

  const claim = async (): Promise<boolean> => {
    const { held, takenOverLeaseIds } = await slots.acquire(slot, maxPerUser);
    for (const leaseId of takenOverLeaseIds) takeovers.publishSeatTaken({ userId, leaseId });
    return held;
  };

  // T060: 모든 Pod를 합친 상한. 슬롯 저장소(Redis) 장애면 로컬 상한만으로 허용하고(가용성 우선), 핑 때 다시 잡는다.
  let isCounted = false;
  try {
    isCounted = await claim();
    if (!isCounted) {
      lease.release();
      return { fullScope: 'global' };
    }
  } catch (error) {
    logger.warn('sse_slot_backend_error', { message: errorMessage(error) });
  }

  const checkSeat = async () => {
    isCounted = await (isCounted ? slots.renew(slot, maxPerUser) : claim());
    if (!isCounted) lease.close();
  };

  let hasLeft = false;
  let lastCheck = Promise.resolve();
  return {
    seat: {
      onClose: lease.onClose,
      renew: () => {
        if (!hasLeft) lastCheck = checkSeat().catch(() => {});
      },
      release: () => {
        lease.release();
        if (hasLeft) return;
        hasLeft = true;
        lastCheck
          .then(() => slots.release(slot))
          .catch(() => {
            // 임대는 만료로 회수된다
          });
      },
    },
  };
}
