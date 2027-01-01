import * as stylex from '@stylexjs/stylex';
import { ErrorComponent, type ErrorComponentProps } from '@tanstack/react-router';
import { SessionCheck } from '@/routes/-session-check';
import { SessionUnavailableError } from '@/routes/-signed-in-user';
import { useT } from '@/shared/i18n';
import { Button, Screen, Text } from '@/shared/ui';
import { space } from '@/styles/tokens.stylex';

const styles = stylex.create({
  center: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space.lg,
    paddingBlock: space.emptyStateY,
  },
});

export function SessionUnavailable({ error }: ErrorComponentProps) {
  if (!(error instanceof SessionUnavailableError)) return <ErrorComponent error={error} />;
  if (error.reason === 'signed-out') return <SessionCheck />;
  return <SessionRetry />;
}

function SessionRetry() {
  const t = useT();
  return (
    <Screen>
      <div role="alert" {...stylex.props(styles.center)}>
        <Text variant="bodyLgStrong" align="center">
          {t.session.unavailable}
        </Text>
        <Button tone="brand" size="lg" onClick={() => window.location.reload()}>
          {t.session.retry}
        </Button>
      </div>
    </Screen>
  );
}
