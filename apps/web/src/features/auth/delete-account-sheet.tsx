import { revalidateLogic, useForm, useSelector } from '@tanstack/react-form';
import { useAtom } from '@tanstack/react-store';
import { deleteAccountRequestSchema, MAX_LOGIN_PASSWORD_LENGTH } from '@tooday/shared';
import { useAuthAction } from '@/entities/auth/context';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { AccountSheetActions } from '@/features/auth/account-sheet-actions';
import { styles } from '@/features/auth/settings-screen.styles';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useFormMessages } from '@/shared/form';
import { FormTextField } from '@/shared/form-text-field';
import { useT } from '@/shared/i18n';
import { BottomSheet, Stack } from '@/shared/ui';

export function DeleteAccountSheet() {
  const t = useT();
  const { deleteAccountStepAtom } = useSettingsStore();
  const [step, setStep] = useAtom(deleteAccountStepAtom);
  const deleteAccount = useAuthAction('deleteAccount');
  const messages = useFormMessages(deleteAccountRequestSchema, (t) => ({
    password: {
      min_length: t.settings.security.deleteAccount.passwordRequired,
      max_length: t.auth.password.tooLong({ max: MAX_LOGIN_PASSWORD_LENGTH }),
    },
  }));
  const form = useForm({
    defaultValues: { password: '' },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: deleteAccountRequestSchema },
    onSubmit: ({ value }) => deleteAccount.mutateAsync(value, { onSuccess: resetAndClose }).catch(() => undefined),
  });
  const isSubmitting = useSelector(form.store, (state) => state.isSubmitting);

  const resetAndClose = () => {
    deleteAccount.reset();
    form.reset();
    setStep('closed');
  };
  const close = () => {
    if (!isSubmitting) resetAndClose();
  };
  const copy = t.settings.security.deleteAccount;

  return (
    <BottomSheet open={step !== 'closed'} onClose={close} ariaLabel={step === 'confirm' ? copy.confirmTitle : copy.warningTitle}>
      {step === 'confirm' ? (
        <>
          <BottomSheet.Header>
            <BottomSheet.Title>{copy.confirmTitle}</BottomSheet.Title>
            <BottomSheet.Description>{copy.confirmDescription}</BottomSheet.Description>
          </BottomSheet.Header>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <Stack gap="lg" sx={styles.sheetActions}>
              <form.Field name="password">
                {(field) => (
                  <FormTextField
                    field={field}
                    messages={messages}
                    label={t.settings.security.currentPassword}
                    size="xl"
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                  />
                )}
              </form.Field>
              <AccountSheetActions
                errorMessage={deleteAccount.isError ? accountErrorMessage(deleteAccount.error, t) : null}
                confirmType="submit"
                confirmLabel={copy.confirm}
                confirmTone="danger"
                isPending={isSubmitting}
                onCancel={close}
              />
            </Stack>
          </form>
        </>
      ) : (
        <>
          <BottomSheet.Header>
            <BottomSheet.Title>{copy.warningTitle}</BottomSheet.Title>
            <BottomSheet.Description>{copy.warningDescription}</BottomSheet.Description>
          </BottomSheet.Header>
          <Stack gap="md" sx={styles.sheetActions}>
            <AccountSheetActions
              errorMessage={null}
              confirmType="button"
              confirmLabel={copy.continue}
              confirmTone="danger"
              isPending={false}
              onConfirm={() => setStep('confirm')}
              onCancel={close}
            />
          </Stack>
        </>
      )}
    </BottomSheet>
  );
}
