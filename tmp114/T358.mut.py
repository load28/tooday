W='apps/web/src/'; R=W+'routes/_app/_tabs/today/route.tsx'; H=W+'shared/today.ts'
TEST='cd apps/web && bunx --no-install tsc --noEmit && bunx --no-install vitest run src'
MUTANTS=[
('바꾸지 않음(통과해야 함)',H,'capMs','capMs'),
('서버에서 읽어도 던지지 않음',H,"if (typeof window === 'undefined') throw","if (false) throw"),
('다시 안 봄',H,'setTimeout(check, LOOK_EVERY_MS)','setTimeout(() => {}, LOOK_EVERY_MS)'),
('한 시간마다 봄',H,'= 60_000','= 3_600_000'),
('가려져도 엶',H," || document.visibilityState !== 'visible'",''),
('겹쳐 엶',H,'reopening || ','(reopening && failures < 0) || '),
('실패하면 그만둠',H,'setTimeout(check, fullJitterDelayMs(failures, RETRY))','setTimeout(() => {}, fullJitterDelayMs(failures, RETRY))'),
('간격이 안 늘어남',H,'failures += 1;',''),
('다시 보일 때 안 봄',H,"document.addEventListener('visibilitychange', check);",''),
('떠나도 안 멈춤(타이머)',H,"      clearTimeout(timer);\n      document.remove","      document.remove"),
('떠나도 안 멈춤(보임)',H,"document.removeEventListener('visibilitychange', check);",''),
('처음에 안 봄',H,'    void check();\n',''),
('새 날을 기다리지 않고 엶',R,"await taskCacheSession.get(user.id).preload({ kind: 'range', ...weekRange(readToday()) })","void taskCacheSession.get(user.id).preload({ kind: 'range', ...weekRange(readToday()) }).catch(() => {})"),
('옛 날의 범위를 미리 받음',R,"...weekRange(readToday()) });\n    await","...weekRange(today) });\n    await"),
('라우트를 새로 열지 않음',R,'await router.invalidate();','void router;'),
('고른 날을 남김',R,' key={today}',''),
('인사이트가 안 바뀜',W+'routes/_app/_tabs/insights/route.tsx',"() => router.invalidate()",'async () => void router'),
]
