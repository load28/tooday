import * as stylex from '@stylexjs/stylex';
import { layer, space } from '@/styles/tokens.stylex';

export const styles = stylex.create({
  // SyncErrorNotice와 같은 위치·층 — 액션 실패를 화면 위에 잠깐 알린다.
  notice: {
    position: 'fixed',
    insetInline: space.pageX,
    top: space.md,
    zIndex: layer.overlay,
    pointerEvents: 'none',
  },
});
