import * as stylex from '@stylexjs/stylex';
import { anim, color, radii, size as sizeVars, space } from '@/styles/tokens.stylex';

const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)';

export const styles = stylex.create({
  group: { display: 'flex', flexDirection: 'column', gap: space.xl, minWidth: 0 },
  cardBody: { display: 'flex', flexDirection: 'column', gap: space.xl, minWidth: 0 },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.xl, minWidth: 0 },
  legend: { display: 'flex', alignItems: 'center', gap: space.xl, flexShrink: 0 },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: space.sm },
  axis: { display: 'flex', justifyContent: 'space-between', gap: space.xl, minWidth: 0 },

  // 일별 막대 — 폭은 flex로 N등분(7개든 28개든 가로 스크롤 없음)
  daily: {
    margin: 0,
    display: 'flex',
    alignItems: 'flex-end',
    gap: space['2xs'],
    height: `calc(${sizeVars.tapXl} * 2)`,
    minWidth: 0,
  },
  dailyCol: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    height: '100%',
  },
  dailyBar: (ratio: number) => ({
    display: 'flex',
    alignItems: 'flex-end',
    width: '100%',
    maxWidth: sizeVars['4xl'],
    height: `${ratio * 100}%`,
    borderTopLeftRadius: radii.xs,
    borderTopRightRadius: radii.xs,
    backgroundColor: color.borderStrong,
    overflow: 'hidden',
    transitionProperty: 'height',
    transitionDuration: { default: anim.durationSlow, [REDUCED_MOTION]: '0ms' },
    transitionTimingFunction: anim.easingStandard,
  }),
  dailyBarEmpty: {
    width: '100%',
    maxWidth: sizeVars['4xl'],
    height: sizeVars['2xs'],
    borderRadius: radii.xs,
    backgroundColor: color.border,
  },
  dailyFill: (ratio: number) => ({
    width: '100%',
    height: `${ratio * 100}%`,
    backgroundColor: color.primary,
    transitionProperty: 'height',
    transitionDuration: { default: anim.durationSlow, [REDUCED_MOTION]: '0ms' },
    transitionTimingFunction: anim.easingStandard,
  }),

  // 가로 막대 한 줄: 라벨 | 막대 | 수치
  rateList: { display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 },
  rateRow: {
    display: 'grid',
    gridTemplateColumns: `calc(${sizeVars['4xl']} * 2) 1fr ${sizeVars.tapLg}`,
    alignItems: 'center',
    gap: space.xl,
    minWidth: 0,
    minHeight: sizeVars['4xl'],
  },
  // 프로젝트 줄은 이름이 길 수 있어 2단: 이름·수치 / 막대
  projectRow: { display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 },
  projectHead: { display: 'flex', alignItems: 'center', gap: space.md, minWidth: 0 },
  projectName: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', minWidth: 0 },
  projectValue: { flexShrink: 0 },
});
