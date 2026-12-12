import { type AnyFormApi, useSelector } from '@tanstack/react-form';
import { Text } from '@/shared/ui';

export function FormSubmitError({ form }: { form: AnyFormApi }) {
  const message = useSelector(form.store, (state) => state.errorMap.onSubmit);
  return typeof message === 'string' ? (
    <Text variant="bodySm" tone="danger" align="center">
      {message}
    </Text>
  ) : null;
}
