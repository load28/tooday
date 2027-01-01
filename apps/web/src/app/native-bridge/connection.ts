import { NATIVE_PROTOCOL, type NativeCapability, nativeMethods } from '@tooday/shared';
import { createNativeBridge, type NativeBridge } from '@/app/native-bridge/protocol';
import type { NativeTransport } from '@/app/native-bridge/transport';

export type NativeConnection =
  | { kind: 'browser' }
  | { kind: 'app'; capabilities: ReadonlySet<NativeCapability>; bridge: NativeBridge }
  | { kind: 'unknown' };

function isCapability(name: string): name is NativeCapability {
  return name !== 'initialize' && Object.hasOwn(nativeMethods, name);
}

export async function startNativeConnection(transport: NativeTransport | null): Promise<NativeConnection> {
  if (!transport) return { kind: 'browser' };
  const bridge = createNativeBridge(transport);
  try {
    const { protocol, capabilities } = await bridge.call('initialize', { protocol: NATIVE_PROTOCOL });
    if (protocol !== NATIVE_PROTOCOL) return { kind: 'unknown' };
    return { kind: 'app', capabilities: new Set(capabilities.filter(isCapability)), bridge };
  } catch {
    return { kind: 'unknown' };
  }
}
