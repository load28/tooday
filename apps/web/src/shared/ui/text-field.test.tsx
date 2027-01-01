// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Input, PasswordInput } from '@/shared/ui/input';
import { PasswordField, TextField } from '@/shared/ui/text-field';

function RejectedInputs() {
  return (
    <>
      {/* @ts-expect-error */}
      <Input type="password" />
      {/* @ts-expect-error */}
      <TextField label="비밀번호" type="password" />
      {/* @ts-expect-error */}
      <PasswordInput autoComplete="current-password" maxLength={128} />
      {/* @ts-expect-error */}
      <PasswordField label="비밀번호" autoComplete="current-password" maxLength={128} />
      {/* @ts-expect-error */}
      <PasswordField label="비밀번호" autoComplete="email" />
    </>
  );
}

afterEach(cleanup);

describe('비밀번호 입력 (T407)', () => {
  it('가려진 칸으로 그리고 길이 상한을 걸지 않으며, 자동 완성 이름은 그대로 전한다', () => {
    render(<PasswordField label="비밀번호" name="new-password" autoComplete="new-password" />);
    const input = screen.getByLabelText<HTMLInputElement>('비밀번호');
    expect({
      type: input.type,
      name: input.name,
      autoComplete: input.getAttribute('autocomplete'),
      maxLength: input.maxLength,
    }).toEqual({
      type: 'password',
      name: 'new-password',
      autoComplete: 'new-password',
      maxLength: -1,
    });
  });

  it('글자 칸은 길이 상한을 그대로 전한다', () => {
    render(<TextField label="이름" maxLength={5} />);
    expect(screen.getByLabelText<HTMLInputElement>('이름').maxLength).toBe(5);
  });

  it('입력·글자 칸에 password 종류를, 비밀번호 입력에 길이 상한과 다른 자동 완성 이름을 주는 코드는 컴파일에서 거부한다', () => {
    expect(RejectedInputs).toBeTypeOf('function');
  });
});
