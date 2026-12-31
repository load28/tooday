import { useT } from '@/shared/i18n';
import { Button, Text } from '@/shared/ui';

type AccountSheetActionsProps = {
  errorMessage: string | null;
  confirmLabel: string;
  confirmTone: 'brand' | 'danger';
  isPending: boolean;
  onCancel: () => void;
} & ({ confirmType: 'submit'; onConfirm?: never } | { confirmType: 'button'; onConfirm: () => void });

export function AccountSheetActions({
  errorMessage,
  confirmType,
  confirmLabel,
  confirmTone,
  isPending,
  onConfirm,
  onCancel,
}: AccountSheetActionsProps) {
  const t = useT();
  return (
    <>
      {errorMessage === null ? null : (
        <Text variant="bodySm" tone="danger" align="center" role="alert">
          {errorMessage}
        </Text>
      )}
      <Button type={confirmType} tone={confirmTone} size="xl" fullWidth loading={isPending} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <Button tone="ghost" size="xl" fullWidth disabled={isPending} onClick={onCancel}>
        {t.settings.cancel}
      </Button>
    </>
  );
}
