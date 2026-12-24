import { useEffect, useEffectEvent, useState } from 'react';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';
import { toIsoDate } from '@/shared/time';

const RETRY: Backoff = { baseMs: 3_000, capMs: 30_000 };
const LOOK_EVERY_MS = 60_000;

export function readToday(): string {
  if (typeof window === 'undefined') throw new Error('오늘은 브라우저에서만 읽는다. 오늘을 그리는 라우트에는 ssr: false를 둔다.');
  return toIsoDate(new Date());
}

export function useToday(openedOn: string, prepare: (day: string) => Promise<unknown>): string {
  const [today, setToday] = useState(openedOn);
  const prepareDay = useEffectEvent(prepare);
  useEffect(() => {
    const left = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let preparing = false;
    let failures = 0;
    async function look() {
      if (preparing || document.visibilityState !== 'visible') return;
      clearTimeout(timer);
      const day = readToday();
      if (day === today) {
        timer = setTimeout(look, LOOK_EVERY_MS);
        return;
      }
      preparing = true;
      const isReady = await prepareDay(day).then(
        () => true,
        () => false,
      );
      preparing = false;
      if (left.signal.aborted) return;
      if (isReady) {
        setToday(day);
        return;
      }
      timer = setTimeout(look, fullJitterDelayMs(failures, RETRY));
      failures += 1;
    }
    void look();
    document.addEventListener('visibilitychange', look, { signal: left.signal });
    return () => {
      left.abort();
      clearTimeout(timer);
    };
  }, [today]);
  return today;
}
