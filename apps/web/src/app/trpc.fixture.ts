import { createTrpc, type SessionListeners, type TrpcContext } from '@/app/trpc';

export function createTestTrpc(listeners: Partial<SessionListeners> = {}): TrpcContext {
  return createTrpc({ onSessionLost: () => {}, onAccountChanged: () => {}, ...listeners });
}
