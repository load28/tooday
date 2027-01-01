// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionUnavailable } from '@/routes/-session-unavailable';
import { SessionUnavailableError } from '@/routes/-signed-in-user';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');

function renderError(error: Error) {
  return render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <SessionUnavailable error={error} reset={() => {}} />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SessionUnavailable', () => {
  it('알 수 없음이면 다시 시도 버튼이 문서를 다시 읽는다', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    renderError(new SessionUnavailableError('unknown'));
    expect(screen.getByRole('alert').textContent).toContain(t.session.unavailable);
    fireEvent.click(screen.getByRole('button', { name: t.session.retry }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('앱이 로그아웃 상태면 다시 시도 없이 기다림 화면을 보인다', () => {
    renderError(new SessionUnavailableError('signed-out'));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
