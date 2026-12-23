import { revalidateLogic, useForm, useSelector } from '@tanstack/react-form';
import { useAtom } from '@tanstack/react-store';
import {
  changePasswordRequestSchema,
  deleteAccountRequestSchema,
  MAX_LOGIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '@tooday/shared';
import { useAuthAction } from '@/entities/auth/context';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { styles } from '@/features/auth/settings-screen.styles';
import { useSettingsStore } from '@/features/auth/settings-store';
import { fieldErrorMessage, useFormMessages } from '@/shared/form';
import { useT } from '@/shared/i18n';
import { BottomSheet, Button, Stack, Text, TextField } from '@/shared/ui';

/** 설정 > 보안 섹션 (T051 D): 비밀번호 변경 · 모든 기기 로그아웃 · 계정 삭제 */
export function SecuritySection() {
  const t = useT();
  const { changePasswordOpenAtom, logoutAllConfirmationOpenAtom, deleteAccountStepAtom } = useSettingsStore();
  const [, setChangeOpen] = useAtom(changePasswordOpenAtom);
  const [, setLogoutAllOpen] = useAtom(logoutAllConfirmationOpenAtom);
  const [, setDeleteStep] = useAtom(deleteAccountStepAtom);

  return (
    <Stack as="section" gap="xs" aria-label={t.settings.security.label}>
      <Text variant="label" tone="tertiary">
        {t.settings.security.label}
      </Text>
      <Button tone="ghost" size="lg" fullWidth onClick={() => setChangeOpen(true)}>
        {t.settings.security.changePassword.action}
      </Button>
      <Button tone="ghost" size="lg" fullWidth onClick={() => setLogoutAllOpen(true)}>
        {t.settings.security.logoutAll.action}
      </Button>
      <Button tone="dangerSoft" size="lg" fullWidth onClick={() => setDeleteStep('warning')}>
        {t.settings.security.deleteAccount.action}
      </Button>
    </Stack>
  );
}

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
              <TextField
                label={t.settings.security.currentPassword}
                size="xl"
                type="password"
                name="current-password"
                autoComplete="current-password"
                maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.currentTarget.value)}
                error={fieldErrorMessage(field.state.meta.errors, messages.currentPassword)}
              />
            )}
          </form.Field>
          <form.Field name="newPassword">
            {(field) => (
              <TextField
                label={t.settings.security.newPassword}
                size="xl"
                type="password"
                name="new-password"
                autoComplete="new-password"
                maxLength={MAX_PASSWORD_LENGTH}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.currentTarget.value)}
                error={fieldErrorMessage(field.state.meta.errors, messages.newPassword)}
              />
            )}
          </form.Field>
          {changePassword.isError ? (
            <Text variant="bodySm" tone="danger" align="center" role="alert">
              {accountErrorMessage(changePassword.error, t)}
            </Text>
          ) : null}
          <Button type="submit" tone="brand" size="xl" fullWidth loading={isSubmitting}>
            {t.settings.security.changePassword.submit}
          </Button>
          <Button type="button" tone="ghost" size="xl" fullWidth disabled={isSubmitting} onClick={close}>
            {t.settings.security.cancel}
          </Button>
        </Stack>
      </form>
    </BottomSheet>
  );
}

export function LogoutAllConfirmationSheet({ navigateToLogin }: { navigateToLogin: () => Promise<unknown> }) {
  const t = useT();
  const { logoutAllConfirmationOpenAtom } = useSettingsStore();
  const [open, setOpen] = useAtom(logoutAllConfirmationOpenAtom);
  const logoutAll = useAuthAction('logoutAll');
  const close = () => {
    if (logoutAll.isPending) return;
    logoutAll.reset();
    setOpen(false);
  };
  const confirm = () =>
    logoutAll.mutate(undefined, {
      onSuccess: () => {
        setOpen(false);
        return navigateToLogin();
      },
    });

  return (
    <BottomSheet open={open} onClose={close} ariaLabel={t.settings.security.logoutAll.confirmTitle}>
      <BottomSheet.Header>
        <BottomSheet.Title>{t.settings.security.logoutAll.confirmTitle}</BottomSheet.Title>
        <BottomSheet.Description>{t.settings.security.logoutAll.confirmDescription}</BottomSheet.Description>
      </BottomSheet.Header>
      <Stack gap="md" sx={styles.sheetActions}>
        {logoutAll.isError ? (
          <Text variant="bodySm" tone="danger" align="center" role="alert">
            {accountErrorMessage(logoutAll.error, t)}
          </Text>
        ) : null}
        <Button tone="danger" size="xl" fullWidth loading={logoutAll.isPending} onClick={confirm}>
          {t.settings.security.logoutAll.confirm}
        </Button>
        <Button tone="ghost" size="xl" fullWidth disabled={logoutAll.isPending} onClick={close}>
          {t.settings.security.cancel}
        </Button>
      </Stack>
    </BottomSheet>
  );
}

export function DeleteAccountSheet({ navigateToLogin }: { navigateToLogin: () => Promise<unknown> }) {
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
    onSubmit: ({ value }) =>
      deleteAccount
        .mutateAsync(value, {
          onSuccess: () => {
            resetAndClose();
            return navigateToLogin();
          },
        })
        .catch(() => undefined),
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
                  <TextField
                    label={t.settings.security.currentPassword}
                    size="xl"
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.currentTarget.value)}
                    error={fieldErrorMessage(field.state.meta.errors, messages.password)}
                  />
                )}
              </form.Field>
              {deleteAccount.isError ? (
                <Text variant="bodySm" tone="danger" align="center" role="alert">
                  {accountErrorMessage(deleteAccount.error, t)}
                </Text>
              ) : null}
              <Button type="submit" tone="danger" size="xl" fullWidth loading={isSubmitting}>
                {copy.confirm}
              </Button>
              <Button type="button" tone="ghost" size="xl" fullWidth disabled={isSubmitting} onClick={close}>
                {t.settings.security.cancel}
              </Button>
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
            <Button tone="danger" size="xl" fullWidth onClick={() => setStep('confirm')}>
              {copy.continue}
            </Button>
            <Button tone="ghost" size="xl" fullWidth onClick={close}>
              {t.settings.security.cancel}
            </Button>
          </Stack>
        </>
      )}
    </BottomSheet>
  );
}
