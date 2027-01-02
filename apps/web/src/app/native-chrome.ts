import type { WebToNativeParams } from '@tooday/shared';
import type { NativeConnection } from '@/app/native-bridge/connection';
import type { NativeBridge } from '@/app/native-bridge/protocol';

export type NativeChrome = WebToNativeParams<'chrome.changed'>;

export interface NativeChromeSource {
  current(): NativeChrome;
  subscribe(onChange: () => void): () => void;
}

export function reportNativeChrome(bridge: Pick<NativeBridge, 'notify'>, source: NativeChromeSource): () => void {
  let last: NativeChrome | undefined;
  const send = () => {
    const chrome = source.current();
    if (last && last.tab === chrome.tab && last.sheetOpen === chrome.sheetOpen && last.canGoBack === chrome.canGoBack) return;
    last = chrome;
    bridge.notify('chrome.changed', chrome);
  };
  send();
  return source.subscribe(send);
}

export interface NativeBack {
  closeTopSheet(): boolean;
  canGoBack(): boolean;
  goBack(): void;
}

export function handleNativeBack(bridge: Pick<NativeBridge, 'on'>, back: NativeBack): () => void {
  return bridge.on('back.pressed', () => {
    if (back.closeTopSheet()) return;
    if (back.canGoBack()) back.goBack();
  });
}

export function createNativeReady(connection: Promise<NativeConnection>, chrome: () => NativeChromeSource): () => void {
  let announced = false;
  return () => {
    if (announced) return;
    announced = true;
    void connection.then((connected) => {
      if (connected.kind !== 'app') return;
      connected.bridge.notify('initialized', {});
      reportNativeChrome(connected.bridge, chrome());
    });
  };
}
