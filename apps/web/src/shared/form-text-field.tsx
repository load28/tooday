import type { ComponentProps } from 'react';
import { type FieldMessage, fieldErrorMessage } from '@/shared/form';
import { TextField } from '@/shared/ui';

interface TextFieldBinding<TName extends string> {
  name: TName;
  state: { value: string; meta: { errors: readonly unknown[] } };
  handleBlur: () => void;
  handleChange: (value: string) => void;
}

type FormTextFieldProps<TName extends string> = Omit<
  ComponentProps<typeof TextField>,
  'value' | 'onBlur' | 'onChange' | 'error'
> & {
  field: TextFieldBinding<TName>;
  messages: { [K in TName]?: FieldMessage };
};

export function FormTextField<TName extends string>({ field, messages, ...textField }: FormTextFieldProps<TName>) {
  return (
    <TextField
      {...textField}
      value={field.state.value}
      onBlur={field.handleBlur}
      onChange={(event) => field.handleChange(event.currentTarget.value)}
      error={fieldErrorMessage(field.state.meta.errors, messages[field.name])}
    />
  );
}
