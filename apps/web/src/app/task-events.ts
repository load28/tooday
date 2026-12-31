import { safeRandomUUID } from '@tanstack/react-db';
import {
  SYNC_ACCOUNT_CHANGED_EVENT,
  SYNC_CHANGE_EVENT,
  SYNC_CONNECTION_PARAM,
  SYNC_EVENTS_PATH,
  SYNC_PING_EVENT,
  SYNC_PING_INTERVAL_MS,
} from '@tooday/shared';
import { accountUrl } from '@/app/bff-fetch';
import { refreshSession } from '@/app/refresh-session';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';

const RECONNECT_BACKOFF: Backoff = { baseMs: 30_000, capMs: 60_000 };
export const LONGEST_SILENCE_MS = SYNC_PING_INTERVAL_MS * 2.5;

interface TaskEventsSubscription {
  userId: string;
  onChange: () => void;
  onSessionLost: () => void;
  onAccountChanged: () => void;
}

/** SSE는 사용자별 변경 힌트만 전달한다. 수명은 호출한 컬렉션 동기화가 소유한다. */
export function subscribeTaskEvents({ userId, onChange, onSessionLost, onAccountChanged }: TaskEventsSubscription): () => void {
  const address = accountUrl(SYNC_EVENTS_PATH, userId, { [SYNC_CONNECTION_PARAM]: safeRandomUUID() });
  let closed = false;
  let refreshedOnce = false;
  let failures = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let source: EventSource;
  const reconnectAfter = (ms: number) => {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      source.close();
      refreshedOnce = false;
      connect();
    }, ms);
  };
  const reconnectLater = () => {
    reconnectAfter(fullJitterDelayMs(failures, RECONNECT_BACKOFF));
    failures += 1;
  };
  const reconnectIfSilent = () => reconnectAfter(LONGEST_SILENCE_MS);
  const connect = () => {
    source = new EventSource(address, { withCredentials: true });
    reconnectIfSilent();
    for (const sign of ['open', SYNC_PING_EVENT, SYNC_CHANGE_EVENT]) source.addEventListener(sign, reconnectIfSilent);
    source.addEventListener(SYNC_CHANGE_EVENT, () => {
      refreshedOnce = false;
      failures = 0;
      onChange();
    });
    source.addEventListener(SYNC_ACCOUNT_CHANGED_EVENT, () => {
      clearTimeout(reconnectTimer);
      source.close();
      onAccountChanged();
    });
    source.addEventListener('error', () => {
      if (closed) return;
      if (source.readyState !== EventSource.CLOSED) {
        reconnectIfSilent();
        return;
      }
      clearTimeout(reconnectTimer);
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
