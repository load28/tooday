S='apps/web/src/features/projects/project-detail-screen.styles.ts';D='apps/web/src/features/projects/project-detail-screen.tsx'
TEST='bun test ./scripts/signed-in-screens.test.ts -t "T384"'
MUTANTS=[('바꾸지 않음',S,"contentVisibility: 'auto'","contentVisibility: 'auto'"),
('모두 그림(main)',S,"contentVisibility: 'auto', ",""),
('이름을 안 줌',D,"            aria-label={`${task.title} ${task.startAt}`}\n",""),
('이름에 시각이 빠짐',D,"aria-label={`${task.title} ${task.startAt}`}","aria-label={task.title}"),
('어림 높이가 틀림',S,"auto ${sizeVars.tapLg}","auto ${sizeVars.tap}"),
('어림 높이가 없음',S,", containIntrinsicBlockSize: `auto ${sizeVars.tapLg}`",""),
]
