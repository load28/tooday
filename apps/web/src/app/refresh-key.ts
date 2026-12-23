import { refreshKeySchema } from '@tooday/shared';
import * as v from 'valibot';

const STORAGE_KEY = 'tooday:refresh-key';

let lastKey: string | null = null;

function storedKey(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return v.is(refreshKeySchema, stored) ? stored : null;
  } catch {
    return null;
  }
}

function newKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function pendingRefreshKey(): string {
  const key = storedKey() ?? lastKey ?? newKey();
  lastKey = key;
  try {
    window.localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // 저장소를 못 쓰면 이 탭의 재시도만 같은 키를 쓴다.
  }
  return key;
}

export function discardRefreshKey(): void {
  lastKey = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장소를 못 쓰면 지울 것도 없다.
  }
}
