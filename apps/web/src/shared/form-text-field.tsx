import type { ChangeEvent, ComponentProps } from 'react';
import { type FieldMessage, fieldErrorMessage } from '@/shared/form';
import { PasswordField, TextField } from '@/shared/ui';

interface TextFieldBinding<TName extends string> {
  name: TName;
  state: { value: string; meta: { errors: readonly unknown[] } };
  handleBlur: () => void;
  handleChange: (value: string) => void;
}

interface FormBinding<TName extends string> {
  field: TextFieldBinding<TName>;
  messages: { [K in TName]?: FieldMessage };
}

type BoundProps = 'value' | 'onBlur' | 'onChange' | 'error';

type FormTextFieldProps<TName extends string> = Omit<ComponentProps<typeof TextField>, BoundProps> & FormBinding<TName>;

type FormPasswordFieldProps<TName extends string> = Omit<ComponentProps<typeof PasswordField>, BoundProps> & FormBinding<TName>;

function bind<TName extends string>({ field, messages }: FormBinding<TName>) {
  return {
    value: field.state.value,
    onBlur: field.handleBlur,
    onChange: (event: ChangeEvent<HTMLInputElement>) => field.handleChange(event.currentTarget.value),
    error: fieldErrorMessage(field.state.meta.errors, messages[field.name]),
  };
}

export function FormTextField<TName extends string>({ field, messages, ...textField }: FormTextFieldProps<TName>) {
  return <TextField {...textField} {...bind({ field, messages })} />;
}

export function FormPasswordField<TName extends string>({ field, messages, ...passwordField }: FormPasswordFieldProps<TName>) {
  return <PasswordField {...passwordField} {...bind({ field, messages })} />;
}
