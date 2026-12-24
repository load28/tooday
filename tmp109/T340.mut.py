W='apps/web/src/'
S=W+'app/trpc.ts';F=W+'entities/task/change-feed.ts';E=W+'app/task-events.ts';I=W+'app/idempotent-retry.ts';K=W+'shared/backoff.ts';A=W+'entities/task/aggregate-retry.ts'
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/app/trpc.test.ts src/app/task-events.test.ts src/app/idempotent src/router.test.ts src/entities/task src/app/session-cookies.test.ts src/app/account-changed.test.ts src/features/insights'
Q='{ baseMs: 200, capMs: 2_000, withinMs: 5_000 }'
MUTANTS=[
('갱신 cap 60초',S,Q,'{ baseMs: 200, capMs: 60_000, withinMs: 5_000 }'),
('갱신 cap 1.7초',S,Q,'{ baseMs: 200, capMs: 1_700, withinMs: 5_000 }'),
('갱신 base 100',S,Q,'{ baseMs: 100, capMs: 2_000, withinMs: 5_000 }'),
('갱신 within 4초',S,Q,'{ baseMs: 200, capMs: 2_000, withinMs: 4_000 }'),
('갱신 within 6초',S,Q,'{ baseMs: 200, capMs: 2_000, withinMs: 6_000 }'),
('409 뒤 200에서 시각 안 남김',S,'  if (res.ok) {\n    markCookiesRenewed();','  if (res.ok) {\n    if (!retried) markCookiesRenewed();'),
('409 뒤 200에서 키 안 버림',S,"  if (res.ok || res.status === 401) discardRefreshKey();","  if ((res.ok && !retried) || res.status === 401) discardRefreshKey();"),
('409 뒤 401에서 키 안 버림',S,"  if (res.ok || res.status === 401) discardRefreshKey();","  if (res.ok || (res.status === 401 && !retried)) discardRefreshKey();"),
('델타 base',F,'{ baseMs: 3000, capMs: 30_000 }','{ baseMs: 2000, capMs: 30_000 }'),
('델타 cap',F,'{ baseMs: 3000, capMs: 30_000 }','{ baseMs: 3000, capMs: 60_000 }'),
('SSE base',E,'{ baseMs: 30_000, capMs: 60_000 }','{ baseMs: 20_000, capMs: 60_000 }'),
('SSE cap',E,'{ baseMs: 30_000, capMs: 60_000 }','{ baseMs: 30_000, capMs: 600_000 }'),
('멱등 쓰기 횟수 둘',I,'attempts = 3','attempts = 2'),
('멱등 쓰기 횟수 넷',I,'attempts = 3','attempts = 4'),
('멱등 쓰기 간격',I,'baseDelayMs = 300','baseDelayMs = 3_000'),
('멱등 쓰기 간격 늘리지 않음',I,'baseDelayMs * 2 ** (attempt - 1)','baseDelayMs'),
('흩지 않음',K,'Math.random() * ',''),
('늘리지 않음',K,'baseMs * 2 ** failures','baseMs'),
('집계 간격 고정',A,'fullJitterDelayMs(failures, RETRY_BACKOFF)','fullJitterDelayMs(0, RETRY_BACKOFF)'),
('설정 파일을 뺌','apps/web/vite.config.ts',"    test: { setupFiles: ['./vitest.setup.ts'] },\n",''),
('늘 0','apps/web/vitest.setup.ts','0.5','0'),
]
