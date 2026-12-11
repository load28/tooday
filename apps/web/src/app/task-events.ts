import { SYNC_CHANGE_EVENT, SYNC_EVENTS_PATH } from '@tooday/shared';
import { bffUrl, refreshSession } from '@/app/trpc';

const THROTTLED_RECONNECT_DELAY_MS = 30_000;

/** SSE는 사용자별 변경 힌트만 전달한다. 수명은 호출한 컬렉션 동기화가 소유한다. */
export function subscribeTaskEvents(listener: () => void, onSessionLost: () => void): () => void {
  let closed = false;
  let refreshedOnce = false;
  let source: EventSource;
  const connect = () => {
    source = new EventSource(bffUrl(SYNC_EVENTS_PATH), { withCredentials: true });
    source.addEventListener(SYNC_CHANGE_EVENT, () => {
      refreshedOnce = false;
      listener();
    });
    source.addEventListener('open', listener);
    source.addEventListener('error', () => {
      if (closed || source.readyState !== EventSource.CLOSED || refreshedOnce) return;
      refreshedOnce = true;
      source.close();
      refreshSession().then(
        (ok) => {
          if (closed) return;
          if (ok) connect();
          else onSessionLost();
        },
        () => {
          // 리프레시 한도(429)·서버 장애(5xx·네트워크, T065) — 세션 상실이 아니다. 잠시 뒤 다시 붙는다(재접속 시 인증 재확인).
          if (closed) return;
          setTimeout(() => {
            if (!closed) {
              refreshedOnce = false;
              connect();
            }
          }, THROTTLED_RECONNECT_DELAY_MS);
        },
      );
    });
  };
  connect();
  return () => {
    closed = true;
    source.close();
  };
}
