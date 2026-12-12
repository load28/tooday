// @vitest-environment jsdom
import { useForm } from '@tanstack/react-form';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as v from 'valibot';
import { afterEach, describe, expect, it } from 'vitest';
import { fieldErrors, formError } from '@/shared/form';
import { FormSubmitError } from '@/shared/form-submit-error';

const schema = v.object({ name: v.string() });

type SubmitResult = ReturnType<typeof formError> | ReturnType<typeof fieldErrors<typeof schema>>;

function SubmitForm({ result }: { result: SubmitResult }) {
  const form = useForm({
    defaultValues: { name: '' },
    validators: { onSubmitAsync: async () => result },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Field name="name">{(field) => <p data-testid="field-error">{field.state.meta.errors.join()}</p>}</form.Field>
      <button type="submit">submit</button>
      <FormSubmitError form={form} />
    </form>
  );
}

afterEach(cleanup);

describe('FormSubmitError', () => {
  it('제출 검증이 폼 오류를 돌려주면 그 문구를 보여 준다', async () => {
    render(<SubmitForm result={formError('요청에 실패했습니다.')} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByText('요청에 실패했습니다.')).toBeTruthy());
  });

  it('필드에 귀속된 오류는 폼 오류로 보여 주지 않는다', async () => {
    const { container } = render(<SubmitForm result={fieldErrors(schema, { name: '이름 오류' })} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByTestId('field-error').textContent).toBe('이름 오류'));
    expect(container.querySelector('span')).toBeNull();
  });
});
