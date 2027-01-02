import type { NativeParams } from '@tooday/shared';
import type { NativeConnection } from '@/app/native-bridge/connection';

export type AccountScreen = NativeParams<'account.open'>['screen'];
export type AccountOpen = 'completed' | 'cancelled' | 'not-in-app' | 'failed';

export async function openAppAccount(connection: Promise<NativeConnection>, screen: AccountScreen): Promise<AccountOpen> {
  const current = await connection;
  if (current.kind !== 'app' || !current.capabilities.has('account.open')) return 'not-in-app';
  try {
    return (await current.bridge.call('account.open', { screen })).status;
  } catch {
    return 'failed';
  }
}
