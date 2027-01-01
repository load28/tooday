import type { NativeConnection } from '@/app/native-bridge/connection';

export type SessionEnd = 'ended' | 'not-in-app' | 'unknown';

export async function endAppSession(connection: Promise<NativeConnection>): Promise<SessionEnd> {
  const current = await connection;
  if (current.kind === 'unknown') return 'unknown';
  if (current.kind === 'browser' || !current.capabilities.has('session.end')) return 'not-in-app';
  await current.bridge.call('session.end', {}).catch(() => undefined);
  return 'ended';
}
