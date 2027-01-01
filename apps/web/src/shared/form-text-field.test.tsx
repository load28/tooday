// @vitest-environment jsdom
import { revalidateLogic, useForm } from '@tanstack/react-form';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as v from 'valibot';
import { afterEach, describe, expect, it } from 'vitest';
import { FormPasswordField, FormTextField } from '@/shared/form-text-field';

const schema = v.object({ color: v.picklist(['blue', 'mint']), name: v.pipe(v.string(), v.minLength(1)) });
type Values = v.InferInput<typeof schema>;
const defaultValues: Values = { color: 'blue', name: '' };
const messagesOfAnotherForm = { title: '제목을 적어 주세요.' };
const messages = { color: '색을 골라 주세요.', name: { min_length: '이름을 적어 주세요.' } };

function NameForm({ name }: { name: string }) {
  const form = useForm({
    defaultValues: { ...defaultValues, name },
    validationLogic: revalidateLogic({ mode: 'blur' }),
    validators: { onDynamic: schema },
  });
  return (
    <>
      <form.Field name="name">
        {(field) => <FormTextField field={field} messages={messages} label="이름" name="full-name" maxLength={5} />}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.name}>{(name) => <output>{name}</output>}</form.Subscribe>
    </>
  );
}

function RejectedFields() {
  const form = useForm({ defaultValues });
  return (
    <>
      <form.Field name="color">
        {(field) => (
          // @ts-expect-error
          <FormTextField field={field} messages={messages} label="색" />
        )}
      </form.Field>
      <form.Field name="name">
        {(field) => (
          // @ts-expect-error
          <FormTextField field={field} messages={messagesOfAnotherForm} label="이름" />
        )}
      </form.Field>
      <form.Field name="name">
        {(field) => (
          // @ts-expect-error
          <FormTextField field={field} messages={messages} label="이름" type="password" />
        )}
      </form.Field>
      <form.Field name="name">
        {(field) => (
          // @ts-expect-error
          <FormPasswordField field={field} messages={messages} label="이름" autoComplete="new-password" maxLength={5} />
        )}
      </form.Field>
    </>
  );
}

function PasswordForm() {
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({ mode: 'blur' }),
    validators: { onDynamic: schema },
  });
  return (
    <>
      <form.Field name="name">
        {(field) => (
          <FormPasswordField field={field} messages={messages} label="이름" name="secret" autoComplete="new-password" />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.name}>{(name) => <output>{name}</output>}</form.Subscribe>
    </>
  );
}

const input = () => screen.getByLabelText<HTMLInputElement>('이름');

afterEach(cleanup);

describe('FormTextField (T375)', () => {
  it('폼의 값을 보이고 적은 글자를 폼의 값으로 넣으며, 입력칸의 속성은 그대로 전한다', () => {
    render(<NameForm name="하나" />);
    expect(input().value).toBe('하나');
    fireEvent.change(input(), { target: { value: '미민' } });
    expect(screen.getByRole('status').textContent).toBe('미민');
    expect({ value: input().value, name: input().name, maxLength: input().maxLength }).toEqual({
      value: '미민',
      name: 'full-name',
      maxLength: 5,
    });
  });

  it('칸을 떠난 것을 폼에 알리고, 검증 오류는 문구 묶음에서 그 칸의 문구로 보인다', async () => {
    render(<NameForm name="" />);
    expect(input().getAttribute('aria-invalid')).toBeNull();
    fireEvent.blur(input());
    expect(await screen.findByText('이름을 적어 주세요.')).toBeTruthy();
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  it('비밀번호 칸도 폼의 값과 칸을 떠난 것, 검증 문구를 같은 방법으로 잇고 길이 상한 없이 가려진 칸으로 그린다 (T407)', async () => {
    render(<PasswordForm />);
    fireEvent.change(input(), { target: { value: 'a'.repeat(200) } });
    expect(screen.getByRole('status').textContent).toBe('a'.repeat(200));
    expect({ type: input().type, name: input().name, maxLength: input().maxLength }).toEqual({
      type: 'password',
      name: 'secret',
      maxLength: -1,
    });
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.blur(input());
    expect(await screen.findByText('이름을 적어 주세요.')).toBeTruthy();
  });

  it('글자가 아닌 칸, 그 칸의 문구가 없는 묶음, 글자 칸의 password 종류, 비밀번호 칸의 길이 상한은 컴파일에서 거부한다', () => {
    expect(RejectedFields).toBeTypeOf('function');
  });
});
