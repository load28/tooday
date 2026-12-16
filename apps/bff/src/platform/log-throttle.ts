import type { Logger } from '#bff/platform/logging';

/** 같은 이름의 경고는 1분에 한 번 — 장애 중 요청마다 찍혀 로그가 폭주하지 않게 */
export const THROTTLED_WARN_INTERVAL_MS = 60_000;

export type ThrottledWarn<Event extends string> = (event: Event, fields: Record<string, unknown>) => void;

/**
 * 같은 이름의 경고를 intervalMs에 한 번만 남기고, 그 사이 건너뛴 횟수를 다음 줄의 suppressed에 싣는다.
 * 이름마다 따로 센다 — 한 장애에서 원인이 다른 경고가 서로를 가리지 않는다.
 * 이름마다 상태를 하나씩 두므로 이름은 코드가 정한 상수만 넘긴다(사용자 입력을 이름으로 쓰지 않는다).
 */
export function createThrottledWarn<Event extends string>({
  logger,
  intervalMs = THROTTLED_WARN_INTERVAL_MS,
  now = Date.now,
}: {
  logger: Pick<Logger, 'warn'>;
  intervalMs?: number;
  now?: () => number;
}): ThrottledWarn<Event> {
  const windows = new Map<Event, { loggedAt: number; suppressed: number }>();
  return (event, fields) => {
    const current = now();
    const window = windows.get(event);
    if (window && current - window.loggedAt < intervalMs) {
      window.suppressed += 1;
      return;
    }
    logger.warn(event, { ...fields, suppressed: window?.suppressed ?? 0 });
    windows.set(event, { loggedAt: current, suppressed: 0 });
  };
}
