import * as stylex from '@stylexjs/stylex';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { useRouter } from '@tanstack/react-router';
import { useAtom } from '@tanstack/react-store';
import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { useAuthServerQueries } from '@/entities/auth/context';
import { ChangePasswordSheet } from '@/features/auth/change-password-sheet';
import { DeleteAccountSheet } from '@/features/auth/delete-account-sheet';
import { LogoutAllConfirmationSheet, LogoutConfirmationSheet } from '@/features/auth/logout-sheets';
import { styles } from '@/features/auth/settings-screen.styles';
import type { OpenAccountScreen } from '@/features/auth/settings-security-section';
import { SecuritySection } from '@/features/auth/settings-security-section';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useT } from '@/shared/i18n';
import { AppBar, Button, Screen, Stack, Text } from '@/shared/ui';

export function SettingsScreen({ openAccountScreen }: { openAccountScreen: OpenAccountScreen }) {
  const router = useRouter();
  const auth = useAuthServerQueries();
  const t = useT();

  const { data: sessions } = useLiveSuspenseQuery(auth.sessionView());
  const { logoutConfirmationOpenAtom } = useSettingsStore();
  const [, setConfirmOpen] = useAtom(logoutConfirmationOpenAtom);
  const [notice, setNotice] = useState<string | null>(null);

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
          <SecuritySection openAccountScreen={openAccountScreen} onNotice={setNotice} />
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

      <LogoutConfirmationSheet />
      <ChangePasswordSheet onDone={setNotice} />
      <LogoutAllConfirmationSheet />
      <DeleteAccountSheet />
    </>
  );
}
