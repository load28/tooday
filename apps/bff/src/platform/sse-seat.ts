import type { ConnectionLease, ConnectionLimiter } from '#bff/platform/connection-limiter';
import type { Logger } from '#bff/platform/logging';
import { errorMessage } from '#bff/platform/logging';
import type { SseSlotStore } from '#bff/platform/sse-slots';

export interface SseSeat extends ConnectionLease {
  renew: () => void;
}

export type SseSeatResult = { seat: SseSeat } | { fullScope: 'instance' | 'global' };

export interface TakeSseSeatInput {
  userId: string;
  maxPerUser: number;
  connections: ConnectionLimiter;
  slots: SseSlotStore | null;
  logger: Logger;
}

export async function takeSseSeat({ userId, maxPerUser, connections, slots, logger }: TakeSseSeatInput): Promise<SseSeatResult> {
  // T051-A: 사용자당 동시 연결 상한(인스턴스 로컬). 강제 종료(closeAllForUser·종료)용 레지스트리도 겸한다.
  const lease = connections.tryAcquire(userId);
  if (!lease) return { fullScope: 'instance' };
  if (!slots) return { seat: { ...lease, renew: () => {} } };

  // T060: 모든 Pod를 합친 상한. 슬롯 저장소(Redis) 장애면 로컬 상한만으로 허용한다(가용성 우선).
  const slotId = crypto.randomUUID();
  let holdsSlot = false;
  try {
    holdsSlot = await slots.acquire(userId, slotId, maxPerUser);
    if (!holdsSlot) {
      lease.release();
      return { fullScope: 'global' };
    }
  } catch (error) {
    logger.warn('sse_slot_backend_error', { message: errorMessage(error) });
  }

  return {
    seat: {
      onClose: lease.onClose,
      renew: () => {
        if (holdsSlot) slots.renew(userId, slotId).catch(() => {});
      },
      release: () => {
        lease.release();
        if (!holdsSlot) return;
        holdsSlot = false;
        slots.release(userId, slotId).catch(() => {
          // 임대는 만료로 회수된다
        });
      },
    },
  };
}
