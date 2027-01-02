import type { AppRouter } from '@tooday/bff';

export type AuthProcedure = keyof AppRouter['auth'];

export const COOKIE_EFFECT = {
  getCurrentUser: 'kept',
  login: 'renewed',
  signup: 'renewed',
  refresh: 'renewed',
  changePassword: 'renewed',
  logout: 'removed',
  logoutAll: 'removed',
  deleteAccount: 'removed',
  issueWebTicket: 'kept',
} as const satisfies Record<AuthProcedure, 'kept' | 'renewed' | 'removed'>;

const COOKIE_LOCK_NAME = 'tooday:refresh';

/** T063: 탭 간 갱신 조율 — 마지막으로 쿠키를 새로 받은 시각을 같은 출처의 모든 탭이 본다. */
const RENEWED_AT_KEY = 'tooday:refreshed-at';

export function cookiesRenewedAt(): number {
  try {
    return Number(window.localStorage.getItem(RENEWED_AT_KEY)) || 0;
  } catch {
    return 0;
  }
}

const cookieListeners = new Set<() => void>();

export function onCookiesChanged(listener: () => void): () => void {
  cookieListeners.add(listener);
  return () => cookieListeners.delete(listener);
}

export function announceCookiesChanged(): void {
  for (const listener of cookieListeners) {
    try {
      listener();
    } catch {}
  }
}

export function markCookiesRenewed(): void {
  announceCookiesChanged();
  try {
    window.localStorage.setItem(RENEWED_AT_KEY, String(Date.now()));
  } catch {
    // 저장소를 못 쓰면(사파리 사생활 보호 등) 탭 간 조율만 빠진다. 서버 유예가 남는다.
  }
}

class CookiesTakenError extends Error {
  constructor() {
    super('cookies taken');
    this.name = 'CookiesTakenError';
  }
}

/** 같은 출처의 모든 탭에서 하나씩만 실행한다. 잠금을 얻지 못하면(Web Locks가 없거나 거절하면) 그대로 실행한다. */
async function holdCookies<T>(work: (taken: AbortSignal) => Promise<T>, options: LockOptions): Promise<T> {
  const taken = new AbortController();
  let result: Promise<T> | undefined;
  let finished = false;
  const run = () => {
    result = work(taken.signal).finally(() => {
      finished = true;
    });
    return result;
  };
  try {
    return await navigator.locks.request(COOKIE_LOCK_NAME, options, run);
  } catch {
    if (!result) return run();
    if (finished) return result;
    taken.abort();
    throw new CookiesTakenError();
  }
}

export function replaceCookies<T>(work: (taken: AbortSignal) => Promise<T>): Promise<T> {
  return holdCookies(work, { steal: true });
}

export async function renewCookies<T>(work: (taken: AbortSignal) => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await holdCookies(work, {});
    } catch (error) {
      if (!(error instanceof CookiesTakenError)) throw error;
    }
  }
}
