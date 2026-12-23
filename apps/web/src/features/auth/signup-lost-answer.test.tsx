// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { APP_ERROR_CODES, type AppErrorCode, signupRequestSchema } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import type { ReactNode } from 'react';
import * as v from 'valibot';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignupInput } from '@/entities/auth/server-cache';
import { SignupScreen } from '@/features/auth/signup-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn(), navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock('@/entities/auth/context', () => ({ useAuthAction: () => ({ mutateAsync: mocks.mutateAsync }) }));

const t = getDictionary('ko');
const CONTENT = { name: '홍 길동', email: 'a@b.co', password: 'password123' };

const rejected = (httpStatus: number, appCode?: AppErrorCode) =>
  TRPCClientError.from({ error: { code: -32000, message: 'x', data: { code: 'x', httpStatus, appCode } } } as never);

function open() {
  const screenOf = () => (
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <SignupScreen />
    </I18nProvider>
  );
  const { container, rerender } = render(screenOf());
  const fill = (content: Partial<typeof CONTENT>) => {
    for (const [name, value] of Object.entries(content)) {
      fireEvent.change(container.querySelector(`input[name="${name}"]`) as HTMLInputElement, { target: { value } });
    }
  };
  const submit = async (message?: string) => {
    const before = mocks.mutateAsync.mock.calls.length;
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(before + 1));
    if (message) await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    else await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: '/today' }));
  };
  fill(CONTENT);
  return { fill, submit, redraw: () => rerender(screenOf()) };
}

const sent = (): SignupInput[] => mocks.mutateAsync.mock.calls.map(([input]) => input);
const keys = () => sent().map(({ signupKey }) => signupKey);

afterEach(() => {
  cleanup();
  mocks.mutateAsync.mockReset();
  mocks.navigate.mockReset();
});

describe('답을 잃은 가입을 다시 누르기 (T280)', () => {
  it.each([
    { name: '500', error: rejected(500), message: t.common.error.unexpected },
    { name: '연결이 끊김', error: new TypeError('Failed to fetch'), message: t.common.error.unexpected },
    { name: '503', error: rejected(503, APP_ERROR_CODES.SERVER_BUSY), message: t.auth.serverBusy },
    { name: '429', error: rejected(429, APP_ERROR_CODES.RATE_LIMITED), message: t.auth.rateLimited },
  ])('$name 뒤에 그대로 다시 누르면 같은 가입 키를 보내고 들어간다', async ({ error, message }) => {
    mocks.mutateAsync.mockRejectedValueOnce(error).mockResolvedValue({});
    const { submit, redraw } = open();
    await submit(message);
    expect(mocks.navigate).not.toHaveBeenCalled();
    redraw();
    await submit();
    expect(sent()).toEqual([
      { ...CONTENT, signupKey: expect.any(String) },
      { ...CONTENT, signupKey: keys()[0] },
    ]);
    expect(v.parse(signupRequestSchema, sent()[0])).toEqual(sent()[0]);
  });

  it.each([
    { field: '이름', change: { name: '다른 이름' } },
    { field: '이메일', change: { email: 'c@d.co' } },
    { field: '비밀번호', change: { password: 'password456' } },
  ])('$field 칸을 고치면 다른 키를 보내고, 되돌리면 처음 키를 보낸다', async ({ change }) => {
    mocks.mutateAsync.mockRejectedValue(rejected(500));
    const { fill, submit } = open();
    await submit(t.common.error.unexpected);
    fill(change);
    await submit(t.common.error.unexpected);
    fill(CONTENT);
    await submit(t.common.error.unexpected);
    expect(keys()[1]).not.toBe(keys()[0]);
    expect(keys()[2]).toBe(keys()[0]);
  });

  it('이름과 이메일의 앞뒤 공백만 바꾸면 같은 가입이다', async () => {
    mocks.mutateAsync.mockRejectedValue(rejected(500));
    const { fill, submit } = open();
    await submit(t.common.error.unexpected);
    fill({ name: ` ${CONTENT.name} `, email: `${CONTENT.email} ` });
    await submit(t.common.error.unexpected);
    expect(sent()[1]).toEqual(sent()[0]);
  });

  it('비밀번호의 앞뒤 공백은 다른 비밀번호로 보고 그대로 보낸다', async () => {
    mocks.mutateAsync.mockRejectedValue(rejected(500));
    const { fill, submit } = open();
    await submit(t.common.error.unexpected);
    fill({ password: `${CONTENT.password} ` });
    await submit(t.common.error.unexpected);
    expect(sent()[1]?.password).toBe(`${CONTENT.password} `);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('이미 가입된 이메일이면 그 문구를 보이고, 이메일을 고쳤다 되돌려 보내면 새 키다', async () => {
    mocks.mutateAsync.mockRejectedValue(rejected(409, APP_ERROR_CODES.EMAIL_TAKEN));
    const { fill, submit } = open();
    await submit(t.auth.signup.emailTaken);
    fill({ email: 'c@d.co' });
    fill({ email: CONTENT.email });
    await submit(t.auth.signup.emailTaken);
    expect(keys()[1]).not.toBe(keys()[0]);
  });
});
