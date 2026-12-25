// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RELOAD_ON_MISSING_ENTRY_SCRIPT } from '@/app/reload-on-missing-entry';

const reload = vi.fn();
let closed: AbortController;

beforeEach(() => {
  closed = new AbortController();
  const listen = (type: string, listener: EventListener, capture?: boolean) =>
    window.addEventListener(type, listener, { capture, signal: closed.signal });
  const location = { origin: window.location.origin, reload };
  new Function('addEventListener', 'location', RELOAD_ON_MISSING_ENTRY_SCRIPT)(listen, location);
});

afterEach(() => {
  closed.abort();
  reload.mockClear();
  sessionStorage.clear();
  document.head.replaceChildren();
});

function failToLoad(element: HTMLScriptElement | HTMLLinkElement) {
  document.head.append(element);
  element.dispatchEvent(new Event('error'));
}

const script = (src: string) => Object.assign(document.createElement('script'), { type: 'module', src });

it('진입 스크립트를 받지 못하면 문서를 한 번만 새로 열고, 다른 파일이면 다시 한 번 연다 (T368)', () => {
  failToLoad(script('/assets/index-a.js'));
  expect(reload).toHaveBeenCalledTimes(1);
  failToLoad(script('/assets/index-a.js'));
  expect(reload).toHaveBeenCalledTimes(1);
  failToLoad(script('/assets/index-b.js'));
  expect(reload).toHaveBeenCalledTimes(2);
});

it('미리 받기의 실패, 다른 출처의 스크립트, 실행 중의 오류에는 새로 열지 않는다 (T368)', () => {
  failToLoad(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: '/assets/form.js' }));
  failToLoad(script('https://extension.example/injected.js'));
  window.dispatchEvent(new ErrorEvent('error', { error: new Error('실행 오류') }));
  expect(reload).not.toHaveBeenCalled();
});
