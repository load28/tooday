import { Field } from '@/shared/ui/field';
import { Input, type InputProps, type InputSize, PasswordInput, type PasswordInputProps } from '@/shared/ui/input';

type TextFieldBase = {
  label?: string;
  helper?: string;
  error?: string;
  invalid?: boolean;
  size?: InputSize;
};

type TextFieldProps = TextFieldBase & Omit<InputProps, keyof TextFieldBase | 'variant' | 'sx'>;

type PasswordFieldProps = TextFieldBase & Omit<PasswordInputProps, keyof TextFieldBase | 'variant' | 'sx'>;

/** Field + Input의 단축 조합. 슬롯 구성이 필요하면 Field와 Input을 직접 조합한다. */
export function TextField({ label, helper, error, invalid, size, ...inputProps }: TextFieldProps) {
  return (
    <Field label={label} helper={helper} error={error} invalid={invalid}>
      <Input size={size} {...inputProps} />
    </Field>
  );
}

export function PasswordField({ label, helper, error, invalid, size, ...inputProps }: PasswordFieldProps) {
  return (
    <Field label={label} helper={helper} error={error} invalid={invalid}>
      <PasswordInput size={size} {...inputProps} />
    </Field>
  );
}
