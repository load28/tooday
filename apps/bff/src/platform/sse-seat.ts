import type { ConnectionLimiter } from '#bff/platform/connection-limiter';
import type { Logger } from '#bff/platform/logging';
import { errorMessage } from '#bff/platform/logging';
import type { SseSlotStore } from '#bff/platform/sse-slots';

export interface SseSeat {
  /** 강제 종료(closeAllForUser·프로세스 종료) 때 부를 함수를 건다. 이미 종료됐으면 바로 부른다. */
  onClose(abort: () => void): void;
  renew(): void;
  release(): void;
}

export type SseSeatResult = { seat: SseSeat } | { fullScope: 'instance' | 'global' };

export interface TakeSseSeatInput {
  userId: string;
  maxPerUser: number;
  connections: ConnectionLimiter;
  slots?: SseSlotStore;
  logger: Logger;
}

/**
 * 연결 하나의 자리 — 이 인스턴스의 자리(T051-A)와 모든 Pod가 공유하는 슬롯(T060)을 함께 잡고 함께 놓는다.
 * 슬롯 저장소(Redis) 장애면 이 인스턴스의 자리만으로 허용한다(가용성 우선).
 */
export async function takeSseSeat({ userId, maxPerUser, connections, slots, logger }: TakeSseSeatInput): Promise<SseSeatResult> {
  const lease = connections.tryAcquire(userId);
  if (!lease) return { fullScope: 'instance' };
  if (!slots) return { seat: { onClose: lease.onClose, renew: () => {}, release: lease.release } };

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
