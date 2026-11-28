import * as stylex from '@stylexjs/stylex';

// 타이포 스케일 — 이름 하나가 fontSize·weight·letterSpacing·lineHeight 한 벌을 묶는다.
// stylex.create 안에서는 객체 스프레드가 금지되므로, 사용처에서 `stylex.props(text.body, ...)`로 합친다.
// (.stylex.ts는 defineVars 전용이므로 create는 일반 모듈에 둔다.)
export const text = stylex.create({
  hero: { fontSize: '40px', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: '48px', fontFeatureSettings: '"tnum" 1' },
  display: { fontSize: '24px', fontWeight: 700, letterSpacing: '-0.03em', lineHeight: '30px' },
  title: { fontSize: '18px', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: '24px' },
  subtitle: { fontSize: '17px', fontWeight: 700, letterSpacing: '-0.02em', lineHeight: '22px' },
  bodyLg: { fontSize: '16px', fontWeight: 500, letterSpacing: '-0.01em', lineHeight: '24px' },
  bodyLgStrong: { fontSize: '16px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '24px' },
  body: { fontSize: '14px', fontWeight: 500, letterSpacing: '-0.01em', lineHeight: '22px' },
  bodyStrong: { fontSize: '14px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '22px' },
  bodySm: { fontSize: '13px', fontWeight: 500, letterSpacing: '-0.01em', lineHeight: '20px' },
  label: { fontSize: '13px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '18px' },
  caption: { fontSize: '12px', fontWeight: 500, letterSpacing: '-0.01em', lineHeight: '16px' },
  captionStrong: { fontSize: '12px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '16px' },
  micro: { fontSize: '11px', fontWeight: 600, letterSpacing: '0', lineHeight: '14px' },
  overline: {
    fontSize: '13px',
    fontWeight: 700,
    letterSpacing: '0.02em',
    lineHeight: '18px',
    textTransform: 'uppercase',
  },
  numeric: {
    fontSize: '13px',
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: '18px',
    fontFeatureSettings: '"tnum" 1',
  },
  numericLg: {
    fontSize: '16px',
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: '20px',
    fontFeatureSettings: '"tnum" 1',
  },
});

export type TextStyleName = keyof typeof text;
