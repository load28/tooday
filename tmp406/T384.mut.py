D='apps/web/src/features/projects/project-detail-screen.tsx';R='apps/web/src/shared/ui/row.tsx';C='apps/web/src/shared/ui/card.tsx';T='apps/web/src/styles/text.styles.ts';K='apps/web/src/styles/tokens.stylex.ts'
S='apps/web/src/features/projects/project-detail-screen.styles.ts'
TEST='bun -e "const r=new Bun.RedisClient(process.env.REDIS_TEST_URL);await r.send(`FLUSHALL`,[]);r.close()"; bun test ./scripts/signed-in-screens.test.ts -t "T384"'
P="paddingBlock: space.xl, minHeight: sizeVars.tapLg"
B="bodyStrong: { fontSize: '14px', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: '22px' }"
MUTANTS=[
('바꾸지 않음',D,'const isDone','const isDone'),
('[정당한 바꿈] tapLg 52',K,"tapLg: '48px'","tapLg: '52px'"),
('이름에 제목 두 번',D,"aria-label={`${task.title} ${task.startAt}`}","aria-label={`${task.title} ${task.title} ${task.startAt}`}"),
]
