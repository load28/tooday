F='apps/web/src/shared/time.ts'
TEST='cd apps/web; vitest run src/shared/time.test.ts src/features/today src/features/tasks'
MUTANTS=[('바꾸지 않음',F,'DAY_MIN','DAY_MIN'),
('UTC로 읽음',F,'${iso}T00:00','${iso}'),
('요일 포맷터를 모듈에 붙잡음',F,"  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);","  return (globalThis.W ??= new Intl.DateTimeFormat(locale, { weekday: 'short' })).format(date);"),
('날짜 포맷터를 붙잡음',F,"  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday }).format(date);","  globalThis.D ??= {};\n  return (globalThis.D[weekday] ??= new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday })).format(date);"),
('달을 두 자리로 안 채움',F,'padded(date.getMonth() + 1)','date.getMonth() + 1'),
('날을 두 자리로 안 채움',F,'padded(date.getDate())','date.getDate()'),
('달에 1을 안 더함',F,'date.getMonth() + 1','date.getMonth()'),
('해를 네 자리로 안 채움',F,'padded(date.getFullYear(), 4)','date.getFullYear()'),
('24시로 안 자름',F,'Math.min(DAY_MIN, total)','total'),
('분을 뺌',F,' + Number(minute)',''),
('시를 두 자리로 안 채움',F,'padded(Math.floor(clamped / 60))','Math.floor(clamped / 60)'),
]
