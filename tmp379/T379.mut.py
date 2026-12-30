W='apps/web/src/app/task-events.ts';B='apps/bff/src/sync-events.ts'
TEST='cd apps/web; vitest run src/app/task-events.test.ts src/app/account-changed.test.ts src/entities/task && cd ../bff && bun test src/task-sync.test.ts src/auth-abuse.test.ts src/session-store-outage.test.ts'
S="['open', SYNC_PING_EVENT, SYNC_CHANGE_EVENT]"
MUTANTS=[('바꾸지 않음',W,'closed = true;','closed = true;'),
('핑을 안 들음',W,S,"['open', SYNC_CHANGE_EVENT]"),('열림을 안 들음',W,S,"[SYNC_PING_EVENT, SYNC_CHANGE_EVENT]"),('변경을 안 들음',W,S,"['open', SYNC_PING_EVENT]"),
('열리기 전에는 안 셈',W,"    reconnectIfSilent();\n    for","    for"),
('앞 타이머를 안 지움',W,"    clearTimeout(reconnectTimer);\n    reconnectTimer = setTimeout","    reconnectTimer = setTimeout"),
('옛 연결을 안 닫음',W,"      source.close();\n      refreshedOnce = false;","      refreshedOnce = false;"),
('갱신 중에도 새로 붙음',W,"      }\n      clearTimeout(reconnectTimer);\n      source.close();","      }\n      source.close();"),
('브라우저의 재접속을 소식으로 안 봄',W,"        reconnectIfSilent();\n        return;","        return;"),
('브라우저의 재접속에서 타이머를 지우기만 함',W,"        reconnectIfSilent();\n        return;","        clearTimeout(reconnectTimer);\n        return;"),
('끝낸 구독의 error를 안 거름',W,"      if (closed) return;\n      if (source","      if (source"),
('계정이 바뀌어도 새로 붙음',W,"      clearTimeout(reconnectTimer);\n      source.close();\n      onAccountChanged","      source.close();\n      onAccountChanged"),
('핑 한 번만 놓쳐도 새로 붙음',W,'SYNC_PING_INTERVAL_MS * 2.5','SYNC_PING_INTERVAL_MS * 1.5'),
('핑을 살아난 것으로 봄',W,"    source.addEventListener(SYNC_CHANGE_EVENT, () => {","    source.addEventListener(SYNC_PING_EVENT, () => {\n      failures = 0;\n    });\n    source.addEventListener(SYNC_CHANGE_EVENT, () => {"),
('BFF가 핑을 다른 이름으로',B,'event: SYNC_PING_EVENT','event: SYNC_CHANGE_EVENT'),
('BFF가 핑을 늦게',B,'Math.min(SYNC_PING_INTERVAL_MS,','Math.min(SYNC_PING_INTERVAL_MS * 2,'),
]
