// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { RELOAD_ON_MISSING_ENTRY_SCRIPT } from '@/app/reload-on-missing-entry';

const NONCE = 'nonce-of-this-document';
const reload = vi.fn();
let closed = new AbortController();

function openDocument() {
  closed.abort();
  closed = new AbortController();
  const listen = (type: string, listener: EventListener, capture?: boolean) =>
    window.addEventListener(type, listener, { capture, signal: closed.signal });
  const run = new Function('addEventListener', 'location', 'document', RELOAD_ON_MISSING_ENTRY_SCRIPT);
  run(listen, { reload }, { currentScript: { nonce: NONCE } });
}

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

const finishLoading = () => window.dispatchEvent(new Event('load'));

const entry = (src: string) => Object.assign(document.createElement('script'), { type: 'module', src, nonce: NONCE });

it('진입 스크립트를 받지 못하면 문서를 한 번만 새로 열고, 다른 파일이면 다시 한 번 연다 (T368)', () => {
  openDocument();
  failToLoad(entry('/assets/index-a.js'));
  finishLoading();
  expect(reload).toHaveBeenCalledTimes(1);

  openDocument();
  failToLoad(entry('/assets/index-a.js'));
  finishLoading();
  expect(reload).toHaveBeenCalledTimes(1);

  openDocument();
  failToLoad(entry('/assets/index-b.js'));
  finishLoading();
  expect(reload).toHaveBeenCalledTimes(2);
});

it('받는 도중 떠나거나 멈춰 끝까지 받지 않은 문서는 새로 열지 않고, 다음에 받지 못하면 그때 연다 (T368)', () => {
  openDocument();
  failToLoad(entry('/assets/index-a.js'));
  expect(reload).not.toHaveBeenCalled();

  openDocument();
  failToLoad(entry('/assets/index-a.js'));
  finishLoading();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('미리 받기, 문서가 보내지 않은 스크립트, 실행 중의 오류에는 새로 열지 않는다 (T368)', () => {
  openDocument();
  failToLoad(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: '/assets/form.js', nonce: NONCE }));
  failToLoad(Object.assign(document.createElement('script'), { src: 'https://extension.example/injected.js' }));
  window.dispatchEvent(new ErrorEvent('error', { error: new Error('실행 오류') }));
  finishLoading();
  expect(reload).not.toHaveBeenCalled();
});
