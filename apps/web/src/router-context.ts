import type { NativeConnection } from '@/app/native-bridge/connection';
import type { SessionReconnect } from '@/app/native-bridge/session-reconnect';
import type { AuthServerCache } from '@/entities/auth/server-cache';
import type { TaskCacheSession } from '@/entities/task/cache-session';
import type { OpenAccountScreen } from '@/features/auth/settings-security-section';

export interface RouterAppContext {
  auth: AuthServerCache;
  taskCacheSession: TaskCacheSession;
  prefetchSignedInCode(): void;
  loadSignedInCode(signal?: AbortSignal): Promise<void>;
  endSession(): Promise<void>;
  nativeConnection: Promise<NativeConnection>;
  reconnectSession(): Promise<SessionReconnect>;
  openAccountScreen: OpenAccountScreen;
  announceNativeReady(): void;
}
