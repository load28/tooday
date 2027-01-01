// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { detectNativeTransport, IOS_NATIVE_EVENT } from '@/app/native-bridge/transport';

function host(fields: { webkit?: unknown; tooday?: unknown }) {
  return Object.assign(new EventTarget(), fields);
}

function iosHandler() {
  return { postMessage: vi.fn() };
}

function androidPort() {
  return Object.assign(new EventTarget(), { postMessage: vi.fn() });
}

const iosShape = (handler: unknown) => ({ messageHandlers: { tooday: handler } });

function sameOriginFrame(fields: object) {
  const frame = Object.assign(new EventTarget(), { postMessage: vi.fn(), window: {} }, fields);
  frame.window = frame;
  return frame;
}

function securityError(): never {
  throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError');
}

function crossOriginFrame() {
  const readable = new Set<PropertyKey>(['window', 'postMessage']);
  const frame: object = new Proxy(
    {},
    {
      get: (_, key) => (key === 'window' ? frame : key === 'postMessage' ? () => {} : securityError()),
      has: (_, key) => readable.has(key) || securityError(),
    },
  );
  return frame;
}

const throwingEverywhere = new Proxy({}, { get: securityError, has: securityError });

describe('전송 계층 판별 (T423)', () => {
  it('iOS 모양이면 메시지 처리기로 보낸다', () => {
    const handler = iosHandler();
    const transport = detectNativeTransport(host({ webkit: iosShape(handler) }));

    transport?.send('첫 글');

    expect(handler.postMessage).toHaveBeenCalledExactlyOnceWith('첫 글');
  });

  it('Android 모양이면 주입된 객체로 보낸다', () => {
    const port = androidPort();
    const transport = detectNativeTransport(host({ tooday: port }));

    transport?.send('첫 글');

    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith('첫 글');
  });

  it('둘 다 있으면 iOS를 고른다', () => {
    const handler = iosHandler();
    const port = androidPort();
    const transport = detectNativeTransport(host({ webkit: iosShape(handler), tooday: port }));

    transport?.send('첫 글');

    expect(handler.postMessage).toHaveBeenCalledOnce();
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it.each([
    { when: '아무것도 없다', fields: {} },
    { when: 'window.tooday가 id로 잡힌 요소다', fields: { tooday: document.createElement('div') } },
    { when: 'window.tooday가 이름으로 잡힌 폼이다', fields: { tooday: document.createElement('form') } },
    { when: 'window.webkit이 요소다', fields: { webkit: document.createElement('div') } },
    { when: 'iOS의 postMessage가 함수가 아니다', fields: { webkit: iosShape({ postMessage: 'send' }) } },
    { when: 'Android의 postMessage가 함수가 아니다', fields: { tooday: Object.assign(new EventTarget(), { postMessage: 1 }) } },
    { when: 'Android 객체에 addEventListener가 없다', fields: { tooday: { postMessage: () => {} } } },
    {
      when: 'Android 객체에 removeEventListener가 없다',
      fields: { tooday: { postMessage: () => {}, addEventListener: () => {} } },
    },
    { when: 'window.tooday가 이름으로 잡힌 같은 출처 프레임이다', fields: { tooday: sameOriginFrame({}) } },
    {
      when: 'window.webkit이 안에 이름으로 잡힌 프레임을 둔 같은 출처 프레임이다',
      fields: { webkit: sameOriginFrame(iosShape(sameOriginFrame({}))) },
    },
    { when: 'window.tooday가 다른 출처 프레임이다', fields: { tooday: crossOriginFrame() } },
    { when: 'window.webkit이 다른 출처 프레임이다', fields: { webkit: crossOriginFrame() } },
    { when: 'window.tooday를 읽으면 던진다', fields: { tooday: throwingEverywhere } },
    { when: 'window.webkit을 읽으면 던진다', fields: { webkit: throwingEverywhere } },
  ])('없음으로 본다: $when', ({ fields }) => {
    expect(detectNativeTransport(host(fields))).toBeNull();
  });

  it('window의 속성을 읽는 것부터 던져도 없음으로 본다', () => {
    const target = Object.defineProperty(new EventTarget(), 'tooday', { get: securityError });

    expect(detectNativeTransport(target)).toBeNull();
  });
});

describe('받기 (T423)', () => {
  it('iOS는 window의 tooday:native 이벤트에서 문자열 detail만 받고, 그만 받으면 더 받지 않는다', () => {
    const target = host({ webkit: iosShape(iosHandler()) });
    const received = vi.fn();
    const stop = detectNativeTransport(target)?.listen(received);

    target.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: '답' }));
    target.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: { text: '답' } }));
    target.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT));
    target.dispatchEvent(new MessageEvent('message', { data: '다른 이벤트' }));
    stop?.();
    target.dispatchEvent(new CustomEvent(IOS_NATIVE_EVENT, { detail: '늦은 답' }));

    expect(received.mock.calls).toEqual([['답']]);
  });

  it('Android는 주입된 객체의 message 이벤트에서 문자열 data만 받고, 그만 받으면 더 받지 않는다', () => {
    const port = androidPort();
    const target = host({ tooday: port });
    const received = vi.fn();
    const stop = detectNativeTransport(target)?.listen(received);

    port.dispatchEvent(new MessageEvent('message', { data: '답' }));
    port.dispatchEvent(new MessageEvent('message', { data: new ArrayBuffer(2) }));
    port.dispatchEvent(new MessageEvent('message'));
    target.dispatchEvent(new MessageEvent('message', { data: 'window의 메시지' }));
    stop?.();
    port.dispatchEvent(new MessageEvent('message', { data: '늦은 답' }));

    expect(received.mock.calls).toEqual([['답']]);
  });
});
