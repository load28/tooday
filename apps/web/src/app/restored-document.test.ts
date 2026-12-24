// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { RESTORED_DOCUMENT_SCRIPT } from '@/app/restored-document';

function openDocument() {
  const page = new EventTarget();
  const location = { reload: vi.fn() };
  new Function('addEventListener', 'location', RESTORED_DOCUMENT_SCRIPT)(page.addEventListener.bind(page), location);
  const turn = (type: 'pagehide' | 'pageshow', persisted: boolean) =>
    page.dispatchEvent(Object.assign(new Event(type), { persisted }));
  return { turn, reload: location.reload };
}

const shown = () => getComputedStyle(document.documentElement).visibility !== 'hidden';

afterEach(() => document.documentElement.removeAttribute('style'));

it('얼려 두는 문서는 떠날 때 가리고, 되살아나면 가린 채 다시 읽는다 (T330)', () => {
  const { turn, reload } = openDocument();
  turn('pagehide', true);
  expect(shown()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  turn('pageshow', true);
  expect(shown()).toBe(false);
  expect(reload).toHaveBeenCalledOnce();
});

it('처음 열린 문서와 얼리지 않는 문서는 건드리지 않는다 (T330)', () => {
  const { turn, reload } = openDocument();
  turn('pageshow', false);
  turn('pagehide', false);
  expect(shown()).toBe(true);
  expect(reload).not.toHaveBeenCalled();
});
