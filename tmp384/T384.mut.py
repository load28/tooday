S='apps/web/src/features/projects/project-detail-screen.styles.ts';D='apps/web/src/features/projects/project-detail-screen.tsx'
TEST='bun test ./scripts/signed-in-screens.test.ts -t "T384"'
A="aria-label={`${task.title} ${task.startAt}`}"
MUTANTS=[('바꾸지 않음',S,"contentVisibility: 'auto'","contentVisibility: 'auto'"),
('모두 그림',S,"contentVisibility: 'auto'","contentVisibility: 'visible'"),
('모두 가림',S,"contentVisibility: 'auto'","contentVisibility: 'hidden'"),
('이름을 안 줌',D,"            "+A+"\n",""),
('이름에 시각이 빠짐',D,A,"aria-label={task.title}"),
('이름에 제목이 빠짐',D,A,"aria-label={task.startAt}"),
('어림 높이가 40px',S,"auto ${sizeVars.tapLg}","auto ${sizeVars.tap}"),
('어림 높이가 없음',S,"containIntrinsicBlockSize: `auto ${sizeVars.tapLg}`","containIntrinsicBlockSize: 'none'"),
('그린 높이를 기억하지 않음',S,"`auto ${sizeVars.tapLg}`","sizeVars.tapLg"),
('줄에 보이는 것을 더하고 이름은 그대로',D,"                  {task.startAt}\n","                  {task.startAt} {task.durationMin}\n"),
]
