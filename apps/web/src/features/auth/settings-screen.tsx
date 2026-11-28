import * as stylex from '@stylexjs/stylex';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useAtom } from '@tanstack/react-store';
import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { useAuthAction, useAuthServerQueries } from '@/entities/auth/context';
import { styles } from '@/features/auth/settings-screen.styles';
import {
  ChangePasswordSheet,
  DeleteAccountSheet,
  LogoutAllConfirmationSheet,
  SecuritySection,
} from '@/features/auth/settings-security';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useT } from '@/shared/i18n';
import { AppBar, BottomSheet, Button, Screen, Stack, Text } from '@/shared/ui';

export function SettingsScreen() {
  const navigate = useNavigate();
  const router = useRouter();
  const auth = useAuthServerQueries();
  const t = useT();

  const { data: sessions } = useLiveSuspenseQuery(auth.sessionView());
  const { logoutConfirmationOpenAtom } = useSettingsStore();
  const [, setConfirmOpen] = useAtom(logoutConfirmationOpenAtom);
  const [notice, setNotice] = useState<string | null>(null);
  const navigateToLogin = () => navigate({ to: '/login' });

  return (
    <>
      <Screen
        topBar={
          <AppBar>
            <AppBar.Leading>
              <Button size="icon" shape="square" aria-label={t.common.back} onClick={() => router.history.back()}>
                <ChevronLeft size={22} />
              </Button>
            </AppBar.Leading>
            <AppBar.Title>{t.settings.title}</AppBar.Title>
          </AppBar>
        }
      >
        <div {...stylex.props(styles.page)}>
          <Stack gap="xs">
            <Text variant="label" tone="tertiary">
              {t.settings.account.label}
            </Text>
            <Text variant="body">{sessions[0]?.user?.email}</Text>
          </Stack>
          <SecuritySection />
          {notice ? (
            <Text variant="bodySm" tone="secondary" role="status">
              {notice}
            </Text>
          ) : null}
          <div {...stylex.props(styles.logoutSlot)}>
            <Button tone="danger" size="xl" fullWidth onClick={() => setConfirmOpen(true)}>
              {t.settings.logout.action}
            </Button>
          </div>
        </div>
      </Screen>

      <LogoutConfirmationSheet navigateToLogin={navigateToLogin} />
      <ChangePasswordSheet onDone={setNotice} />
      <LogoutAllConfirmationSheet navigateToLogin={navigateToLogin} />
      <DeleteAccountSheet navigateToLogin={navigateToLogin} />
    </>
  );
}

function LogoutConfirmationSheet({ navigateToLogin }: { navigateToLogin: () => Promise<unknown> }) {
  const t = useT();
  const { logoutConfirmationOpenAtom } = useSettingsStore();
  const [confirmOpen, setConfirmOpen] = useAtom(logoutConfirmationOpenAtom);
  const logout = useAuthAction('logout');
  const confirmLogout = () =>
    logout.mutate(undefined, {
      onSuccess: () => {
        setConfirmOpen(false);
        return navigateToLogin();
      },
    });
  const closeConfirm = () => {
    if (logout.isPending) return;
    logout.reset();
    setConfirmOpen(false);
  };

  return (
    <BottomSheet open={confirmOpen} onClose={closeConfirm} ariaLabel={t.settings.logout.confirmTitle}>
      <BottomSheet.Header>
        <BottomSheet.Title>{t.settings.logout.confirmTitle}</BottomSheet.Title>
        <BottomSheet.Description>{t.settings.logout.confirmDescription}</BottomSheet.Description>
      </BottomSheet.Header>
      <Stack gap="md" sx={styles.sheetActions}>
        {logout.isError ? (
          <Text variant="bodySm" tone="danger" align="center">
            {t.settings.logout.error}
          </Text>
        ) : null}
        <Button tone="danger" size="xl" fullWidth loading={logout.isPending} onClick={confirmLogout}>
          {t.settings.logout.confirm}
        </Button>
        <Button tone="ghost" size="xl" fullWidth disabled={logout.isPending} onClick={closeConfirm}>
          {t.settings.logout.cancel}
        </Button>
      </Stack>
    </BottomSheet>
  );
}
