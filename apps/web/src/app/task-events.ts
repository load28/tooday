import { SYNC_ACCOUNT_CHANGED_EVENT, SYNC_CHANGE_EVENT, SYNC_EVENTS_PATH } from '@tooday/shared';
import { accountUrl } from '@/app/bff-fetch';
import { refreshSession } from '@/app/refresh-session';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';

const RECONNECT_BACKOFF: Backoff = { baseMs: 30_000, capMs: 60_000 };

interface TaskEventsSubscription {
  userId: string;
  onChange: () => void;
  onSessionLost: () => void;
  onAccountChanged: () => void;
}

/** SSE는 사용자별 변경 힌트만 전달한다. 수명은 호출한 컬렉션 동기화가 소유한다. */
export function subscribeTaskEvents({ userId, onChange, onSessionLost, onAccountChanged }: TaskEventsSubscription): () => void {
  let closed = false;
  let refreshedOnce = false;
  let failures = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let source: EventSource;
  const reconnectLater = () => {
    reconnectTimer = setTimeout(
      () => {
        refreshedOnce = false;
        connect();
      },
      fullJitterDelayMs(failures, RECONNECT_BACKOFF),
    );
    failures += 1;
  };
  const connect = () => {
    source = new EventSource(accountUrl(SYNC_EVENTS_PATH, userId), { withCredentials: true });
    source.addEventListener(SYNC_CHANGE_EVENT, () => {
      refreshedOnce = false;
      failures = 0;
      onChange();
    });
    source.addEventListener(SYNC_ACCOUNT_CHANGED_EVENT, () => {
      source.close();
      onAccountChanged();
    });
    source.addEventListener('error', () => {
      if (closed || source.readyState !== EventSource.CLOSED) return;
      source.close();
      if (refreshedOnce) {
        reconnectLater();
        return;
      }
      refreshedOnce = true;
      refreshSession().then(
        (ok) => {
          if (closed) return;
          if (ok) connect();
          else onSessionLost();
        },
        () => {
          // 리프레시 한도(429)·서버 장애(5xx·네트워크, T065) — 세션 상실이 아니다. 잠시 뒤 다시 붙는다(재접속 시 인증 재확인).
          if (!closed) reconnectLater();
        },
      );
    });
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(reconnectTimer);
    source.close();
  };
}
