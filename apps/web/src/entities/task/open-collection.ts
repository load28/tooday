import type { Collection } from '@tanstack/react-db';

export function openCollection(collection: Pick<Collection, 'status' | 'reload' | 'preload'>): Promise<void> {
  return collection.status === 'error' ? collection.reload() : collection.preload();
}
