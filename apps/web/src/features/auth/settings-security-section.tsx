import { useAtom } from '@tanstack/react-store';
import { useSettingsStore } from '@/features/auth/settings-store';
import { useT } from '@/shared/i18n';
import { Button, Stack, Text } from '@/shared/ui';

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
