import { useAtom } from '@tanstack/react-store';
import type { NativeParams } from '@tooday/shared';
import { useState } from 'react';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useT } from '@/shared/i18n';
import { Button, Stack, Text } from '@/shared/ui';

export type AccountScreen = NativeParams<'account.open'>['screen'];
export type AccountOpen = 'completed' | 'cancelled' | 'not-in-app' | 'failed';
export type OpenAccountScreen = (screen: AccountScreen) => Promise<AccountOpen>;

/** 설정 > 보안 섹션 (T051 D): 비밀번호 변경 · 모든 기기 로그아웃 · 계정 삭제 */
export function SecuritySection({
  openAccountScreen,
  onNotice,
}: {
  openAccountScreen: OpenAccountScreen;
  onNotice: (notice: string | null) => void;
}) {
  const t = useT();
  const { changePasswordOpenAtom, logoutAllConfirmationOpenAtom, deleteAccountStepAtom } = useSettingsStore();
  const [, setChangeOpen] = useAtom(changePasswordOpenAtom);
  const [, setLogoutAllOpen] = useAtom(logoutAllConfirmationOpenAtom);
  const [, setDeleteStep] = useAtom(deleteAccountStepAtom);
  const [opening, setOpening] = useState(false);

  async function open(screen: AccountScreen, openOnWeb: () => void) {
    setOpening(true);
    onNotice(null);
    const answer = await openAccountScreen(screen)
      .catch((): AccountOpen => 'failed')
      .finally(() => setOpening(false));
    if (answer === 'not-in-app') openOnWeb();
    else if (answer === 'failed') onNotice(t.settings.security.error.unexpected);
    else if (answer === 'completed' && screen === 'change-password') onNotice(t.settings.security.changePassword.done);
  }

  return (
    <Stack as="section" gap="xs" aria-label={t.settings.security.label}>
      <Text variant="label" tone="tertiary">
        {t.settings.security.label}
      </Text>
      <Button
        tone="ghost"
        size="lg"
        fullWidth
        disabled={opening}
        onClick={() => void open('change-password', () => setChangeOpen(true))}
      >
        {t.settings.security.changePassword.action}
      </Button>
      <Button tone="ghost" size="lg" fullWidth onClick={() => setLogoutAllOpen(true)}>
        {t.settings.security.logoutAll.action}
      </Button>
      <Button
        tone="dangerSoft"
        size="lg"
        fullWidth
        disabled={opening}
        onClick={() => void open('delete-account', () => setDeleteStep('warning'))}
      >
        {t.settings.security.deleteAccount.action}
      </Button>
    </Stack>
  );
}
