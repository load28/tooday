import { type Atom, useAtom } from '@tanstack/react-store';
import { useAuthAction } from '@/entities/auth/context';
import { accountErrorMessage } from '@/features/auth/account-errors';
import { AccountSheetActions } from '@/features/auth/account-sheet-actions';
import { styles } from '@/features/auth/settings-screen.styles';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useT } from '@/shared/i18n';
import { BottomSheet, Stack } from '@/shared/ui';

export function LogoutConfirmationSheet() {
  const t = useT();
  const { logoutConfirmationOpenAtom } = useSettingsStore();
  return (
    <LogoutSheet
      openAtom={logoutConfirmationOpenAtom}
      action="logout"
      copy={t.settings.logout}
      errorMessageOf={() => t.settings.logout.error}
    />
  );
}

export function LogoutAllConfirmationSheet() {
  const t = useT();
  const { logoutAllConfirmationOpenAtom } = useSettingsStore();
  return (
    <LogoutSheet
      openAtom={logoutAllConfirmationOpenAtom}
      action="logoutAll"
      copy={t.settings.security.logoutAll}
      errorMessageOf={(error) => accountErrorMessage(error, t)}
    />
  );
}

type LogoutSheetProps = {
  openAtom: Atom<boolean>;
  action: 'logout' | 'logoutAll';
  copy: { confirmTitle: string; confirmDescription: string; confirm: string };
  errorMessageOf: (error: Error) => string;
};

function LogoutSheet({ openAtom, action, copy, errorMessageOf }: LogoutSheetProps) {
  const [open, setOpen] = useAtom(openAtom);
  const logout = useAuthAction(action);
  const confirm = () => logout.mutate(undefined, { onSuccess: () => setOpen(false) });
  const close = () => {
    if (logout.isPending) return;
    logout.reset();
    setOpen(false);
  };

  return (
    <BottomSheet open={open} onClose={close} ariaLabel={copy.confirmTitle}>
      <BottomSheet.Header>
        <BottomSheet.Title>{copy.confirmTitle}</BottomSheet.Title>
        <BottomSheet.Description>{copy.confirmDescription}</BottomSheet.Description>
      </BottomSheet.Header>
      <Stack gap="md" sx={styles.sheetActions}>
        <AccountSheetActions
          errorMessage={logout.isError ? errorMessageOf(logout.error) : null}
          confirmType="button"
          confirmLabel={copy.confirm}
          confirmTone="danger"
          isPending={logout.isPending}
          onConfirm={confirm}
          onCancel={close}
        />
      </Stack>
    </BottomSheet>
  );
}
