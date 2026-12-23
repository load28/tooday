C='apps/web/src/app/session-cookies.ts';T='apps/web/src/app/trpc.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/app/session-cookies.test.ts src/app/trpc.test.ts src/app/account-changed.test.ts --testTimeout 3000'
MUTANTS=[
('바꾸지 않음(살아남아야 함)',C,'cookies taken','cookies taken!'),
('NON_REFRESHABLE에서 가입을 뺌',T,"new Set(['refresh', 'login', 'signup'])","new Set(['refresh', 'login'])"),
]
