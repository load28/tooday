import { useAtom } from '@tanstack/react-store';
const ACCOUNT_PASSWORD_MAX_LENGTH = 128;
const CURRENT_PASSWORD_MAX_LENGTH = 1024;
const MIN_PASSWORD_LENGTH = 8;
import { type FormEvent, useState } from 'react';
import { useAuthAction } from '@/entities/auth/context';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { styles } from '@/features/auth/settings-screen.styles';
import { useSettingsStore } from '@/features/auth/settings-store';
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
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const currentError = submitted && !currentPassword ? t.settings.security.changePassword.currentRequired : undefined;
  const newError = !submitted
    ? undefined
    : newPassword.length < MIN_PASSWORD_LENGTH
      ? t.settings.security.changePassword.newTooShort({ min: MIN_PASSWORD_LENGTH })
      : newPassword.length > ACCOUNT_PASSWORD_MAX_LENGTH
        ? t.settings.security.changePassword.newTooLong({ max: ACCOUNT_PASSWORD_MAX_LENGTH })
        : undefined;

  const close = () => {
    if (changePassword.isPending) return;
    changePassword.reset();
    setCurrentPassword('');
    setNewPassword('');
    setSubmitted(false);
    setOpen(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!currentPassword || newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > ACCOUNT_PASSWORD_MAX_LENGTH) return;
    changePassword.mutate(
      { currentPassword, newPassword },
      {
        onSuccess: () => {
          changePassword.reset();
          setCurrentPassword('');
          setNewPassword('');
          setSubmitted(false);
          setOpen(false);
          onDone(t.settings.security.changePassword.done);
        },
      },
    );
  };

  return (
    <BottomSheet open={open} onClose={close} ariaLabel={t.settings.security.changePassword.title}>
      <BottomSheet.Header>
        <BottomSheet.Title>{t.settings.security.changePassword.title}</BottomSheet.Title>
        <BottomSheet.Description>{t.settings.security.changePassword.description}</BottomSheet.Description>
      </BottomSheet.Header>
      <form noValidate onSubmit={submit}>
        <Stack gap="lg" sx={styles.sheetActions}>
          <TextField
            label={t.settings.security.currentPassword}
            size="xl"
            type="password"
            name="current-password"
            autoComplete="current-password"
            maxLength={CURRENT_PASSWORD_MAX_LENGTH}
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.currentTarget.value)}
            error={currentError}
          />
          <TextField
            label={t.settings.security.newPassword}
            size="xl"
            type="password"
            name="new-password"
            autoComplete="new-password"
            maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
            value={newPassword}
            onChange={(event) => setNewPassword(event.currentTarget.value)}
            error={newError}
          />
          {changePassword.isError ? (
            <Text variant="bodySm" tone="danger" align="center" role="alert">
              {accountErrorMessage(changePassword.error, t)}
            </Text>
          ) : null}
          <Button type="submit" tone="brand" size="xl" fullWidth loading={changePassword.isPending}>
            {t.settings.security.changePassword.submit}
          </Button>
          <Button type="button" tone="ghost" size="xl" fullWidth disabled={changePassword.isPending} onClick={close}>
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
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const close = () => {
    if (deleteAccount.isPending) return;
    deleteAccount.reset();
    setPassword('');
    setSubmitted(false);
    setStep('closed');
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!password) return;
    deleteAccount.mutate(
      { password },
      {
        onSuccess: () => {
          setPassword('');
          setStep('closed');
          return navigateToLogin();
        },
      },
    );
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
          <form noValidate onSubmit={submit}>
            <Stack gap="lg" sx={styles.sheetActions}>
              <TextField
                label={t.settings.security.currentPassword}
                size="xl"
                type="password"
                name="password"
                autoComplete="current-password"
                maxLength={CURRENT_PASSWORD_MAX_LENGTH}
                value={password}
                onChange={(event) => setPassword(event.currentTarget.value)}
                error={submitted && !password ? copy.passwordRequired : undefined}
              />
              {deleteAccount.isError ? (
                <Text variant="bodySm" tone="danger" align="center" role="alert">
                  {accountErrorMessage(deleteAccount.error, t)}
                </Text>
              ) : null}
              <Button type="submit" tone="danger" size="xl" fullWidth loading={deleteAccount.isPending}>
                {copy.confirm}
              </Button>
              <Button type="button" tone="ghost" size="xl" fullWidth disabled={deleteAccount.isPending} onClick={close}>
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
