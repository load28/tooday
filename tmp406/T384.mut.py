D='apps/web/src/features/projects/project-detail-screen.tsx';R='apps/web/src/shared/ui/row.tsx';C='apps/web/src/shared/ui/card.tsx';T='apps/web/src/styles/text.styles.ts';K='apps/web/src/styles/tokens.stylex.ts'
S='apps/web/src/features/projects/project-detail-screen.styles.ts'
TEST='bun test ./scripts/signed-in-screens.test.ts -t "T384"'
P="paddingBlock: space.xl, minHeight: sizeVars.tapLg"
B="bodyStrong: { fontSize: '14px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '22px' }"
MUTANTS=[
('Row 여백 xl→lg',R,P,"paddingBlock: space.lg, minHeight: sizeVars.tapLg"),
('Row 여백 xl→2xl',R,P,"paddingBlock: space['2xl'], minHeight: sizeVars.tapLg"),
('Row 위 여백만 더함',R,P,"paddingBlock: space.xl, paddingTop: space['3xl'], minHeight: sizeVars.tapLg"),
('Row 최소 높이 tap',R,P,"paddingBlock: space.xl, minHeight: sizeVars.tap"),
('Row 최소 높이 tapXl',R,P,"paddingBlock: space.xl, minHeight: sizeVars.tapXl"),
('화면이 Row를 compact로',D,"            <Row\n","            <Row\n              density=\"compact\"\n"),
('화면이 Row를 spacious로',D,"            <Row\n","            <Row\n              density=\"spacious\"\n"),
('제목 글자만 bodyLgStrong',D,'<Text variant="bodyStrong" tone={isDone','<Text variant="bodyLgStrong" tone={isDone'),
('시각 글자를 display로',D,'<Text variant="numeric" tone="tertiary">','<Text variant="display" tone="tertiary">'),
('시각 글자를 bodyLg로(24px)',D,'<Text variant="numeric" tone="tertiary">','<Text variant="bodyLg" tone="tertiary">'),
('카드 여백 sm',D,'padding="none"\n            aria','padding="sm"\n            aria'),
('어림에 여백 하나 더',S,"2 * ${space.xl}","3 * ${space.xl}"),
('어림의 여백을 2xl',S,"2 * ${space.xl}","2 * ${space['2xl']}"),
('제목의 truncate를 뺌',D," truncate strike"," strike"),
('[정당한 바꿈] bodyStrong 줄 높이 24',T,B,B.replace("22px","24px")),
('[정당한 바꿈] tapLg 52',K,"tapLg: '48px'","tapLg: '52px'"),
('이름에 제목 두 번',D,"aria-label={`${task.title} ${task.startAt}`}","aria-label={`${task.title} ${task.title} ${task.startAt}`}"),
]
