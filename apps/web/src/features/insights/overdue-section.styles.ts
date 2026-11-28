import * as stylex from '@stylexjs/stylex';
import { overdueCheck } from '@/features/insights/overdue-section.stylex';
import { anim, color, radii, size as sizeVars, space } from '@/styles/tokens.stylex';

const FOCUS_VISIBLE = ':is(:focus-visible, [data-focus-visible])';
const HOVER = '@media (hover: hover)';
const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)';

export const styles = stylex.create({
  list: { display: 'flex', flexDirection: 'column', margin: 0, padding: 0, listStyleType: 'none' },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    minWidth: 0,
    minHeight: sizeVars.tapXl,
    paddingBlock: space.md,
    paddingInline: space['2xl'],
    borderTopWidth: { default: '1px', ':first-child': 0 },
    borderTopStyle: 'solid',
    borderTopColor: color.divider,
  },
  // 행 탭(상세 열기) 영역 — 제목·메타가 좌측에서 남는 폭을 모두 쓴다. 높이는 44px 이상.
  open: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    minWidth: 0,
    minHeight: sizeVars.tapLg,
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'center',
    gap: space['2xs'],
    borderRadius: { default: null, [FOCUS_VISIBLE]: radii.xs },
  },
  title: {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: 2,
    overflow: 'hidden',
    overflowWrap: 'anywhere',
  },
  metaCol: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  meta: { display: 'flex', alignItems: 'center', gap: space.sm, minWidth: 0 },
  // 완료 체크 — 시각 박스는 24px, 눌리는 영역은 48×48. 아이콘은 hover/active/focus-visible/pending에만 보인다.
  checkHit: {
    width: sizeVars.tapLg,
    height: sizeVars.tapLg,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    justifyContent: 'center',
    [overdueCheck.iconOpacity]: {
      default: '0',
      ':hover': { default: null, [HOVER]: '1' },
      ':active': '1',
      [FOCUS_VISIBLE]: '1',
      ':is([data-pending="true"])': '1',
    },
  },
  checkBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: sizeVars['4xl'],
    height: sizeVars['4xl'],
    borderRadius: radii.sm,
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: color.borderStrong,
    backgroundColor: color.surface,
    color: color.textTertiary,
  },
  checkIcon: {
    display: 'flex',
    opacity: overdueCheck.iconOpacity,
    transitionProperty: 'opacity',
    transitionDuration: { default: anim.durationBase, [REDUCED_MOTION]: '0ms' },
    transitionTimingFunction: anim.easingStandard,
  },
  more: {
    paddingInline: space['2xl'],
    paddingBlock: space.xl,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: color.divider,
  },
  empty: { display: 'flex', alignItems: 'center', gap: space.xl },
});
