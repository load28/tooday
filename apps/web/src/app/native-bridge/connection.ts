import { NATIVE_PROTOCOL, type NativeCapability, nativeMethods } from '@tooday/shared';
import { createNativeBridge, type NativeBridge } from '@/app/native-bridge/protocol';
import type { NativeTransport } from '@/app/native-bridge/transport';
import { onCookiesChanged } from '@/app/session-cookies';

export type NativeConnection =
  | { kind: 'browser' }
  | { kind: 'app'; capabilities: ReadonlySet<NativeCapability>; bridge: NativeBridge; tabBarHeight?: number }
  | { kind: 'unknown' };

function isCapability(name: string): name is NativeCapability {
  return name !== 'initialize' && Object.hasOwn(nativeMethods, name);
}

export async function startNativeConnection(transport: NativeTransport | null): Promise<NativeConnection> {
  if (!transport) return { kind: 'browser' };
  const bridge = createNativeBridge(transport);
  const answer = await bridge.call('initialize', { protocol: NATIVE_PROTOCOL }).catch(() => null);
  if (answer?.protocol !== NATIVE_PROTOCOL) {
    bridge.close();
    return { kind: 'unknown' };
  }
  onCookiesChanged(() => bridge.notify('cookies.changed', {}));
  const capabilities = new Set(answer.capabilities.filter(isCapability));
  return answer.tabBarHeight === undefined
    ? { kind: 'app', capabilities, bridge }
    : { kind: 'app', capabilities, bridge, tabBarHeight: answer.tabBarHeight };
}
