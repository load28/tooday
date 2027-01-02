import { describe, expect, it, vi } from 'vitest';
import type { NativeConnection } from '@/app/native-bridge/connection';
import { createNativeBridge } from '@/app/native-bridge/protocol';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';
import { createNativeReady, handleNativeBack, type NativeChrome, reportNativeChrome } from '@/app/native-chrome';

function source(initial: NativeChrome) {
  let chrome = initial;
  const listeners = new Set<() => void>();
  return {
    current: () => chrome,
    subscribe: (onChange: () => void) => {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
    change: (next: Partial<NativeChrome>) => {
      chrome = { ...chrome, ...next };
      for (const listener of listeners) listener();
    },
  };
}

const sentChrome = (sent: string[]) => sent.map((text) => JSON.parse(text)).map(({ method, params }) => ({ method, params }));

describe('chrome.changed (T476)', () => {
  it('지금 상태를 바로 한 번 보내고, 바뀔 때마다 전부를 보낸다', () => {
    const { transport, sent } = fakeTransport();
    const chrome = source({ tab: 'today', sheetOpen: false, canGoBack: false });
    reportNativeChrome(createNativeBridge(transport), chrome);

    chrome.change({ sheetOpen: true });
    chrome.change({ tab: null, sheetOpen: false, canGoBack: true });

    expect(sentChrome(sent)).toEqual([
      { method: 'chrome.changed', params: { tab: 'today', sheetOpen: false, canGoBack: false } },
      { method: 'chrome.changed', params: { tab: 'today', sheetOpen: true, canGoBack: false } },
      { method: 'chrome.changed', params: { tab: null, sheetOpen: false, canGoBack: true } },
    ]);
  });

  it.each([
    ['tab', { tab: 'projects' }],
    ['sheetOpen', { sheetOpen: true }],
    ['canGoBack', { canGoBack: true }],
  ] as const)('%s 하나만 바뀌어도 보낸다', (_, next) => {
    const { transport, sent } = fakeTransport();
    const chrome = source({ tab: 'today', sheetOpen: false, canGoBack: false });
    reportNativeChrome(createNativeBridge(transport), chrome);

    chrome.change(next);

    expect(sent).toHaveLength(2);
  });

  it('같은 상태는 다시 보내지 않고, 그만두면 보내지 않는다', () => {
    const { transport, sent } = fakeTransport();
    const chrome = source({ tab: 'today', sheetOpen: false, canGoBack: false });
    const stop = reportNativeChrome(createNativeBridge(transport), chrome);

    chrome.change({});
    stop();
    chrome.change({ sheetOpen: true });

    expect(sent).toHaveLength(1);
  });
});

describe('back.pressed (T476)', () => {
  function pressed(back: { sheet: boolean; canGoBack: boolean }) {
    const fake = fakeTransport();
    const goBack = vi.fn();
    const closeTopSheet = vi.fn(() => back.sheet);
    handleNativeBack(createNativeBridge(fake.transport), { closeTopSheet, canGoBack: () => back.canGoBack, goBack });
    fake.answer({ jsonrpc: '2.0', method: 'back.pressed', params: {} });
    return { goBack, closeTopSheet };
  }

  it('시트가 열려 있으면 시트만 닫는다', () => {
    const { goBack, closeTopSheet } = pressed({ sheet: true, canGoBack: true });
    expect(closeTopSheet).toHaveBeenCalledOnce();
    expect(goBack).not.toHaveBeenCalled();
  });

  it('시트가 없고 돌아갈 화면이 있으면 뒤로 간다', () => {
    expect(pressed({ sheet: false, canGoBack: true }).goBack).toHaveBeenCalledOnce();
  });

  it('둘 다 없으면 아무것도 하지 않는다', () => {
    expect(pressed({ sheet: false, canGoBack: false }).goBack).not.toHaveBeenCalled();
  });
});

describe('initialized (T476)', () => {
  it('앱과 이어졌으면 initialized를 보낸 뒤 지금 상태를 보내고, 두 번 불러도 한 번만 한다', async () => {
    const { transport, sent } = fakeTransport();
    const connection: NativeConnection = { kind: 'app', capabilities: new Set(), bridge: createNativeBridge(transport) };
    const chrome = vi.fn(() => source({ tab: null, sheetOpen: false, canGoBack: false }));
    const announce = createNativeReady(Promise.resolve(connection), chrome);

    announce();
    announce();
    await vi.waitFor(() => expect(sent).toHaveLength(2));

    expect(sentChrome(sent)).toEqual([
      { method: 'initialized', params: {} },
      { method: 'chrome.changed', params: { tab: null, sheetOpen: false, canGoBack: false } },
    ]);
    expect(chrome).toHaveBeenCalledOnce();
  });

  it.each([{ kind: 'browser' }, { kind: 'unknown' }] as const)('앱이 아니면($kind) 아무것도 하지 않는다', async (connection) => {
    const chrome = vi.fn(() => source({ tab: null, sheetOpen: false, canGoBack: false }));

    createNativeReady(Promise.resolve(connection), chrome)();
    await Promise.resolve();
    await Promise.resolve();

    expect(chrome).not.toHaveBeenCalled();
  });
});
