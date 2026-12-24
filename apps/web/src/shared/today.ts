import { useEffect, useEffectEvent, useState } from 'react';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';
import { toIsoDate } from '@/shared/time';

const RETRY: Backoff = { baseMs: 3_000, capMs: 30_000 };
/** 자정에 맞춘 타이머는 기기가 잠들면 늦고, 열린 화면이 모두 같은 순간에 묻게 한다. 그래서 짧은 간격으로 날짜를 본다. */
const LOOK_EVERY_MS = 60_000;

/** 사용자의 오늘('YYYY-MM-DD'). 사용자의 시간대는 브라우저만 안다. 서버에서 부르면 틀린 날짜 대신 오류를 낸다. */
export function readToday(): string {
  if (typeof window === 'undefined') throw new Error('오늘은 브라우저에서만 읽는다. 오늘을 그리는 라우트에는 ssr: false를 둔다.');
  return toIsoDate(new Date());
}

/**
 * 화면에 그릴 오늘. openedOn으로 시작해, 자정이 지나거나 시간대가 바뀌면 새 날로 옮긴다.
 * 새 날에 그릴 것을 prepare로 받은 뒤에 옮기고, 받지 못하면 보던 날을 두고 다시 한다. 가려진 화면은 다시 보일 때 옮긴다.
 */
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
