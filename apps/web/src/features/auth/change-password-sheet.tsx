import { revalidateLogic, useForm, useSelector } from '@tanstack/react-form';
import { useAtom } from '@tanstack/react-store';
import { changePasswordRequestSchema, MAX_LOGIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@tooday/shared';
import { useAuthAction } from '@/entities/auth/context';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { AccountSheetActions } from '@/features/auth/account-sheet-actions';
import { styles } from '@/features/auth/settings-screen.styles';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useFormMessages } from '@/shared/form';
import { FormTextField } from '@/shared/form-text-field';
import { useT } from '@/shared/i18n';
import { BottomSheet, Stack } from '@/shared/ui';

export function ChangePasswordSheet({ onDone }: { onDone: (message: string) => void }) {
  const t = useT();
  const { changePasswordOpenAtom } = useSettingsStore();
  const [open, setOpen] = useAtom(changePasswordOpenAtom);
  const changePassword = useAuthAction('changePassword');
  const messages = useFormMessages(changePasswordRequestSchema, (t) => ({
    currentPassword: {
      min_length: t.settings.security.changePassword.currentRequired,
      max_length: t.auth.password.tooLong({ max: MAX_LOGIN_PASSWORD_LENGTH }),
    },
    newPassword: {
      min_length: t.settings.security.changePassword.newTooShort({ min: MIN_PASSWORD_LENGTH }),
      max_length: t.settings.security.changePassword.newTooLong({ max: MAX_PASSWORD_LENGTH }),
    },
  }));
  const form = useForm({
    defaultValues: { currentPassword: '', newPassword: '' },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: changePasswordRequestSchema },
    onSubmit: ({ value }) =>
      changePassword
        .mutateAsync(value, {
          onSuccess: () => {
            resetAndClose();
            onDone(t.settings.security.changePassword.done);
          },
        })
        .catch(() => undefined),
  });
  const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);

  const resetAndClose = () => {
    changePassword.reset();
    form.reset();
    setOpen(false);
  };
  const close = () => {
    if (!isSubmitting) resetAndClose();
  };

  return (
    <BottomSheet open={open} onClose={close} ariaLabel={t.settings.security.changePassword.title}>
      <BottomSheet.Header>
        <BottomSheet.Title>{t.settings.security.changePassword.title}</BottomSheet.Title>
        <BottomSheet.Description>{t.settings.security.changePassword.description}</BottomSheet.Description>
      </BottomSheet.Header>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <Stack gap="lg" sx={styles.sheetActions}>
          <form.Field name="currentPassword">
            {(field) => (
              <FormTextField
                field={field}
                messages={messages}
                label={t.settings.security.currentPassword}
                size="xl"
                type="password"
                name="current-password"
                autoComplete="current-password"
                maxLength={MAX_LOGIN_PASSWORD_LENGTH}
              />
            )}
          </form.Field>
          <form.Field name="newPassword">
            {(field) => (
              <FormTextField
                field={field}
                messages={messages}
                label={t.settings.security.newPassword}
                size="xl"
                type="password"
                name="new-password"
                autoComplete="new-password"
                maxLength={MAX_PASSWORD_LENGTH}
              />
            )}
          </form.Field>
          <AccountSheetActions
            errorMessage={changePassword.isError ? accountErrorMessage(changePassword.error, t) : null}
            confirmType="submit"
            confirmLabel={t.settings.security.changePassword.submit}
            confirmTone="brand"
            isPending={isSubmitting}
            onCancel={close}
          />
        </Stack>
      </form>
    </BottomSheet>
  );
}
