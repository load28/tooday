import { refreshKeySchema } from '@tooday/shared';
import * as v from 'valibot';

const STORAGE_KEY = 'tooday:refresh-key';

let keyWithoutStorage: string | null = null;

function newRefreshKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function pendingRefreshKey(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (v.is(refreshKeySchema, stored)) return stored;
    const created = newRefreshKey();
    window.localStorage.setItem(STORAGE_KEY, created);
    return created;
  } catch {
    keyWithoutStorage ??= newRefreshKey();
    return keyWithoutStorage;
  }
}

export function discardRefreshKey(): void {
  keyWithoutStorage = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    return;
  }
}
