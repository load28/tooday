import * as stylex from '@stylexjs/stylex';
import { Screen, Spinner } from '@/shared/ui';
import { color, size, space } from '@/styles/tokens.stylex';

const styles = stylex.create({
  center: {
    display: 'flex',
    justifyContent: 'center',
    paddingBlock: space.emptyStateY,
    fontSize: size['4xl'],
    color: color.primary,
  },
});

export function SessionCheck() {
  return (
    <Screen>
      <div {...stylex.props(styles.center)}>
        <Spinner />
      </div>
    </Screen>
  );
}
