import { NATIVE_ERROR_CODES } from '@tooday/shared';
import type { NativeConnection } from '@/app/native-bridge/connection';
import { NativeCallError } from '@/app/native-bridge/protocol';

export type SessionReconnect = 'renewed' | 'signed-out' | 'not-in-app' | 'unknown';

async function reconnect(connection: Promise<NativeConnection>): Promise<SessionReconnect> {
  const current = await connection;
  if (current.kind === 'unknown') return 'unknown';
  if (current.kind === 'browser' || !current.capabilities.has('session.renew')) return 'not-in-app';
  try {
    return (await current.bridge.call('session.renew', {})).status;
  } catch (error) {
    return error instanceof NativeCallError && error.code === NATIVE_ERROR_CODES.methodNotFound ? 'not-in-app' : 'unknown';
  }
}

export function createSessionReconnect(connection: Promise<NativeConnection>): () => Promise<SessionReconnect> {
  let running: Promise<SessionReconnect> | null = null;
  return () => {
    running ??= reconnect(connection).finally(() => {
      running = null;
    });
    return running;
  };
}
