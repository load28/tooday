W='apps/web/src/app/task-events.ts';S='packages/shared/src/sync.ts'
TEST='cd apps/web; vitest run src/app/task-events.test.ts src/app/account-changed.test.ts && cd ../bff && bun test src/task-sync.test.ts src/auth-abuse.test.ts src/session-store-outage.test.ts'
MUTANTS=[
('바꾸지 않음',W,'closed = true;','closed = true;'),
('2.05배',W,'* 2.5','* 2.05'),
('10배',W,'* 2.5','* 10'),
('소식 없어 새로 붙을 때 실패 횟수를 지움',W,"      refreshedOnce = false;\n      connect();","      refreshedOnce = false;\n      failures = 0;\n      connect();"),
('새로 붙을 때 refreshedOnce를 안 지움',W,"      refreshedOnce = false;\n      connect();","      connect();"),
('구독 끝에서 타이머를 안 지움',W,"    closed = true;\n    clearTimeout(reconnectTimer);","    closed = true;"),
('CONNECTING error를 닫힘으로 봄',W,"      if (source.readyState !== EventSource.CLOSED) {\n        reconnectIfSilent();\n        return;\n      }\n",""),
('계약의 간격만 30초로',S,'25_000','30_000'),
]
