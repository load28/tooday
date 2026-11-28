import * as stylex from '@stylexjs/stylex';
import { color, size as sizeVars, space, tracking } from '@/styles/tokens.stylex';

/** 화면 공용 레이아웃 — 섹션은 페이지 좌우 여백 안에서 세로로 쌓는다. */
export const styles = stylex.create({
  // 하단 탭바는 `_tabs` 레이아웃의 푸터(flex 형제)라 본문과 겹치지 않는다 — 마지막 섹션 아래 숨 쉴 여백만 둔다.
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: space['2xl'],
    minWidth: 0,
    // 한국어는 어절 단위로 줄바꿈하고, 공백 없는 긴 문자열만 강제로 끊는다
    wordBreak: 'keep-all',
    overflowWrap: 'break-word',
    paddingTop: space.md,
    paddingInline: space.pageX,
    paddingBottom: space['4xl'],
  },
  section: { display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 },
  sectionHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.xl, minWidth: 0 },
  // 프로그램적 포커스(overdue 카드 → 스크롤)를 받는 제목 — 포커스 링은 보이지 않게 둔다
  focusTarget: { outline: 'none' },
  stateBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space['2xl'],
    paddingBlock: space.emptyStateY,
    paddingInline: space['4xl'],
    textAlign: 'center',
  },
  spinnerSize: { fontSize: sizeVars['4xl'], color: color.primary },
  stateIcon: { color: color.borderStrong, flexShrink: 0 },
  // 카드 안에 들어가는 상태 박스는 바깥 카드가 패딩을 주므로 세로 여백을 줄인다
  errorBox: { paddingBlock: space['2xl'], paddingInline: 0 },
  noticeBox: { paddingBlock: space['2xl'], paddingInline: 0 },
  stateIconPositive: { color: color.success, flexShrink: 0 },
});

/** 기간 세그먼트 — 눈에 보이는 Chip은 작아도 눌리는 영역은 44px 이상이다. */
export const segment = stylex.create({
  // fieldset 기본 여백·테두리를 리셋한다
  group: { display: 'flex', alignItems: 'center', margin: 0, padding: 0, borderWidth: 0, minWidth: 0 },
  button: {
    minWidth: sizeVars.tapLg,
    minHeight: sizeVars.tapLg,
    justifyContent: 'center',
  },
});

export const summary = stylex.create({
  top: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: space.xl, flexWrap: 'wrap' },
  stack: { display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 },
  // 요약 큰 숫자 — 토큰에 이 크기의 text 스타일이 없어 이 한 곳에서만 키운다
  heroNumber: {
    fontSize: '40px',
    lineHeight: '44px',
    fontWeight: 700,
    letterSpacing: tracking.tightest,
    fontFeatureSettings: '"tnum" 1',
    color: color.text,
    margin: 0,
  },
});

export const diagnosis = stylex.create({
  list: { display: 'flex', flexDirection: 'column', gap: space.lg, margin: 0, padding: 0, listStyleType: 'none' },
  // interactive 카드는 버튼이라 폭·정렬을 직접 준다. 최소 높이는 44px 터치 타깃을 보장한다.
  card: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: space.xl,
    width: '100%',
    minHeight: sizeVars.tapLg,
    textAlign: 'left',
  },
  dot: { marginTop: space.md },
  body: { display: 'flex', flexDirection: 'column', gap: space.xs, flexGrow: 1, flexShrink: 1, flexBasis: '0%', minWidth: 0 },
  chevron: { flexShrink: 0, alignSelf: 'center', color: color.textTertiary },
  noneCard: { display: 'flex', alignItems: 'center', gap: space.xl },
});
