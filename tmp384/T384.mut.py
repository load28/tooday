S='apps/web/src/features/projects/project-detail-screen.styles.ts';D='apps/web/src/features/projects/project-detail-screen.tsx'
TEST='bun test ./scripts/signed-in-screens.test.ts -t "T384"'
A="aria-label={`${task.title} ${task.startAt}`}"; H='`auto max(${sizeVars.tapLg}, calc(1lh + 2 * ${space.xl}))`'
C="{ default: null, '@supports (height: 1lh)': 'auto' }"
R="tone={isDone ? 'tertiary' : 'default'} truncate strike"
MUTANTS=[('바꾸지 않음',S,"width: '100%'","width: '100%'"),
('모두 그림',S,C,"'visible'"),
('모두 가림',S,C,"'hidden'"),
('이름을 안 줌',D,"            "+A+"\n",""),
('이름에 시각이 빠짐',D,A,"aria-label={task.title}"),
('이름에 제목이 빠짐',D,A,"aria-label={task.startAt}"),
('줄에 보이는 것을 더하고 이름은 그대로',D,"                  {task.startAt}\n","                  {task.startAt} {task.durationMin}\n"),
('어림 높이가 없음',S,H,"'none'"),
('어림 높이가 48px 고정(시안)',S,H,"`auto ${sizeVars.tapLg}`"),
('가장 작은 높이를 안 봄',S,H,"`auto calc(1lh + 2 * ${space.xl})`"),
('여백을 한쪽만',S,"2 * ${space.xl}","${space.xl}"),
('글자의 줄 높이를 안 줌',D,"[text.bodyStrong, styles.row]","styles.row"),
('다른 글자의 줄 높이',D,"[text.bodyStrong, styles.row]","[text.micro, styles.row]"),
('그린 높이를 기억하지 않음',S,"`auto max(","`max("),
('조건의 단위를 틀림',S,'@supports (height: 1lh)','@supports (height: 1zz)'),
('제목의 truncate를 뺌',D,R,R.replace(' truncate','')),
]
