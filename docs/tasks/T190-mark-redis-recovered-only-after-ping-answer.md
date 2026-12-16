# T190 — Redis 연결은 PING에 답할 때만 회복으로 기록한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/redis/heartbeat.ts`의 `doProbe`는 연결이 끊겨 있으면 PING 대신 `connect()`만 하고, 붙으면 바로
`redis_connection_recovered`를 남겼다. 그래서 `recovered`가 "다시 PING에 답함"과 "다시 붙기만 함" 두 뜻을 가졌다.

- 연결이 되는 것과 명령을 받는 것은 다르다. Redis 7.0.15 `COMMAND INFO`에서 PING 플래그는 `fast`뿐이고, HELLO·AUTH는
  `noscript loading stale fast no_auth allow_busy`다. 56회차 아키텍처 실측: Lua가 `busy-reply-threshold`를 넘긴 동안 새 연결의 connect(HELLO)는
  10ms 안에 되고 그 연결의 PING은 BUSY 오류를 받는다.
- 실측(main 855fb3c, Lua 14초): 구독 연결(`sync-subscribe`)은 BUSY 중 계속 끊기고, heartbeat가 다시 붙이는 순간 BUSY가 끝나기 전에
  `redis_connection_recovered`가 남았다(3회 모두 15.0초, BUSY 끝 17.4~17.5초). 그래서 `docs/security/incident-response.md`가 recovered를
  "BUSY가 끝나기 전일 수도 있다"로 설명해야 했고, 회복 줄로 장애 끝을 판단할 수 없었다.
- 사례: redis-py 5.2.1 `redis/connection.py` `check_health()`(518행)는 `retry.call_with_retry(self._send_ping, self._ping_failed)`다.
  `_send_ping`(508행)은 PONG이 아니면 실패, `_ping_failed`(514행)는 `disconnect()`이고, 재시도의 `send_command`가 끊긴 연결을 먼저 다시 붙인다.
  다시 붙인 뒤에도 PONG을 받아야 건강으로 본다.

## 작업 내용

`doProbe`의 한 점검을 "(끊겨 있으면) connect → PING → 답하면 회복"으로 바꾼다. 실패 처리는 그대로다: connect 실패는 닫지 않고(진행 중인 재연결을 끊지 않게),
PING 실패는 닫고 다시 붙는다.

```ts
async function step(command: 'connect' | 'ping', send: () => Promise<unknown>): Promise<StepOutcome> {
  try {
    await withTimeout(send(), timeoutMs, timeoutError(command));
  } catch (error) {
    if (stopped) return 'stopped';
    markUnresponsive(error);
    return 'failed';
  }
  return stopped ? 'stopped' : 'answered';
}

async function doProbe(): Promise<void> {
  if (!client.connected && (await step('connect', () => client.connect())) !== 'answered') return;
  const ping = await step('ping', () => client.ping());
  if (ping === 'answered') markRecovered();
  else if (ping === 'failed') await reopen();
}
```

- 멈춘 뒤에는 어떤 명령도 보내지 않는다. main은 connect 뒤 PING이 없어 저절로 지켜졌던 것을 `step`의 `stopped` 결과로 명시한다.
- `reopen()`의 connect 뒤에는 PING을 보내지 않는다(지금처럼 다음 점검이 확인). 반쯤 열린 연결 실측이 main과 같다.
- 한 점검이 connect 상한 + PING 상한으로 최대 10초가 될 수 있다. 단일 비행(`probing`)이라 그 사이 점검은 건너뛴다.
  연결된 경로는 바뀌지 않아 알아차리는 시간(주기 5초 + 상한 5초)은 같다.
- `markUnresponsive` 본문은 바꾸지 않는다(T191이 같은 파일의 그 줄을 고친다).
- 문서: `docs/operations/deployment.md` 구독 연결 절의 recovered 문장, LOADING 문장(재시작 직후는 connect timeout — 56회차 아키텍처 실측),
  구독 연결 BUSY 로그 순서. `docs/security/incident-response.md` recovered 행.

기각: connect 성공은 회복이 아니라 다음 점검 PING에 맡기는 형태 — 정지·분단·LOADING 모두 회복 줄이 한 주기(5초) 늦어질 뿐 얻는 것이 없다(연결된 뒤 경로는 같다).

### 상태 × 사건 × 로그 (연결 하나)

| 상황 | 연결이 받는 것 | main 로그 | T190 뒤 로그 | 테스트 |
| --- | --- | --- | --- | --- |
| 평상시 | ping | 없음 | 없음 | PING이 바로 오면 |
| 연결됨, PING 무응답 | ping, close, connect | unresponsive | 같음 | PING이 상한 안에 오지 않으면 |
| 연결됨, PING 오류(BUSY) | ping, close, connect | unresponsive(BUSY) | 같음 | 연결된 채 PING이 오류로 답하면 |
| PING 기다리는 사이 연결이 끊긴 채 상한(구독 연결 BUSY) | ping, (상한 뒤) close, connect | unresponsive(ping timeout) | 같음 | PING을 기다리는 사이 연결이 끊긴 채 상한이 지나도 |
| 끊김, connect 실패 | connect | unresponsive(connect timeout), close 없음 | 같음 | 끊긴 연결이면 먼저 다시 붙이고 |
| 끊김(멈춤 기록 뒤), connect 성공, PING 답 | connect, ping | recovered(connect 뒤) | recovered(PING 뒤) | 끊긴 연결이 다시 붙어도 PING 답을 받기 전에는 |
| 끊김(멈춤 기록 뒤), connect 성공, PING 오류 | connect, ping, close, connect | recovered(거짓) | 없음 | 끊긴 연결이 다시 붙었는데 PING이 오류로 답하면 |
| 끊김(건강 상태에서), connect 성공, PING 오류 | connect, ping, close, connect | 없음 | unresponsive(BUSY) | 응답하던 연결이 끊긴 뒤 다시 붙었는데 |
| 끊김(멈춤 기록 뒤), connect 성공, PING 무응답 | connect, ping, (상한 뒤) close, connect | recovered(거짓) | 없음 | 끊긴 연결이 다시 붙었는데 PING이 답하지 않으면 |
| connect·PING을 기다리는 동안 점검 주기 / 둘 다 끝난 뒤 | connect, ping 한 번씩 / 새 PING | — | 기다리는 중엔 건너뜀, 끝난 뒤엔 새로 보냄 | connect와 PING을 차례로 기다리는 동안 |
| connect 기다리는 중 멈춤 → connect 이행 | connect | 없음 | 없음, PING 안 보냄 | connect를 기다리는 사이 멈추면 |
| 다시 붙은 뒤 PING 기다리는 중 멈춤 → 늦은 답 | connect, ping | 없음 | 없음 | 다시 붙은 뒤 PING을 기다리는 사이 멈추면 |
| 구독 연결, 멈춤 기록 뒤 다시 붙음 + PING 오류(브로커) | …, connect, ping, close, connect | recovered(거짓) | 없음, PING 답 뒤 recovered | 멈춤을 남긴 뒤 끊긴 구독 연결이 다시 붙어도 (T190) |
| 브로커 기동 때 Redis 없음 → 붙음 | connect, subscribe, ping | recovered(connect 뒤) | recovered(PING 뒤) | 기동 때 연결이 없으면, 기동 때 구독 시도가 상한으로 끝난 뒤 |

## 완료 기준

- [x] `markRecovered()` 호출이 PING 성공 경로 한 곳뿐: `grep -n "markRecovered()" apps/bff/src/platform/redis/heartbeat.ts` → 호출 58행, 정의 71행
- [x] 상태표 행마다 테스트, main 코드로 돌리면 새·고친 테스트 9개 실패
- [x] 변이 V1~V11 각각 1개 이상 실패
- [x] 실측 기록(main·T190, Lua BUSY 3회, 정지·반쯤 열림·분단 각 1회)
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과
- [x] 리뷰 반영: 끊긴 채 PING 상한 테스트, incident-response.md LOADING 예시 위치

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(56회차 H1). 개발 설계 동의.
- 2026-12-16: 구현. `heartbeat.test.ts`의 `FakeClient`에 오류로 답하는 PING(`pingError`)과 멈춘 연결 시도를 붙이는 `allowConnect()`를 더했다.
  테스트 8개 추가(heartbeat 7, 브로커 1), 기존 3개(heartbeat "끊긴 연결이면", 브로커 "기동 때" 둘)의 기대 이벤트에 connect 뒤 `ping`을 더했다.
  바꾸지 않는 쪽(연결된 채 BUSY 오류 답)도 테스트로 고정했다.
- 2026-12-16: main 코드(`git show HEAD:…/heartbeat.ts`)로 새·고친 테스트를 돌리면 9개 실패(heartbeat 6, 브로커 3).
- 2026-12-16: 변이 10개 모두 1개 이상 실패(heartbeat·브로커 테스트 43개 기준, 스크립트는 저장소 밖).

  | 변이 | 실패 수 |
  | --- | --- |
  | V1 connect 성공에 markRecovered(옛 동작) | 5 |
  | V2 connect 성공 뒤 PING 생략 | 9 |
  | V3 PING 오류 답도 회복 | 12 |
  | V4 connect 뒤 PING 실패를 reopen 없이 끝냄 | 5 |
  | V5 connect 실패에도 reopen | 6 |
  | V6 connect 성공 뒤 멈춤 확인 없음 | 1 |
  | V7 PING 성공 뒤 멈춤 확인 없음 | 2 |
  | V8 reopen의 connect 뒤 바로 PING | 8 |
  | V9 단일 비행 제거 | 18 |
  | V10 connect 성공에서 건강 플래그를 조용히 true로 | 7 |

  명령 연결만/구독 연결만 고치는 변이는 같은 함수라 만들 수 없다.
- 2026-12-16: 실측. 실제 `createRedisClient`(이름 cmd)와 실제 `createSyncBroker`를 얼릴 수 있는 TCP 프록시 뒤에 띄웠다
  (Bun 1.4.4, redis-server 7.0.15, 데이터 /tmp, 56회차 아키텍처 측정 도구). Lua 14초(4.3초 시작):
  ```
  main  1: 10.0 unresponsive(sync-subscribe) · 15.0 recovered(sync-subscribe) · 17.5 BUSY 끝 · 20.0 recovered(cmd, sync-publish) · 25.0 resubscribed
  main  2: 10.0 unresponsive(sync-subscribe) · 15.0 recovered(sync-subscribe) · 17.4 BUSY 끝 · 20.0 recovered(sync-publish, cmd) · 20.0 resubscribed
  main  3: 10.0 unresponsive(sync-subscribe) · 15.0 recovered(sync-subscribe) · 17.4 BUSY 끝 · 20.0 recovered(sync-publish, cmd) · 25.0 resubscribed
  T190  1: 10.0 unresponsive(sync-subscribe) · 18.3 BUSY 끝 · 20.0 recovered(cmd, sync-publish) · 20.0 resubscribed ×2 · 25.0 recovered(sync-subscribe)
  T190  2: 10.0 unresponsive(sync-subscribe) · 18.2 BUSY 끝 · 20.0 recovered(sync-subscribe, sync-publish, cmd) · 25.0 resubscribed
  T190  3: 10.0 unresponsive(sync-subscribe) · 18.2 BUSY 끝 · 20.0 recovered(cmd, sync-publish) · 20.0 resubscribed ×2 · 25.0 recovered(sync-subscribe)
  ```
  T190에서는 BUSY 중 recovered가 없다. resubscribed 두 줄은 PING 상한이 그 사이 새로 붙은 연결을 닫는 경주(56회차 노트 H2, 다음 후보)이고,
  재구독 중복은 커서가 흡수한다. Redis 정지(5초 정지·25초 재시작)와 반쯤 열림(4.3초 기존 연결만 얼림)은 main과 같은 줄·시각이다
  (정지: 15.0 unresponsive ×3 → 25.2 recovered ×3·resubscribed, 반쯤 열림: 10.0 unresponsive ×2·resubscribed → 15.0 recovered ×2).
  분단(4.3초부터 20초 모두 얼림)은 이번 환경에서 main도 T190도 구독 연결 회복이 30.0초였다(아키텍처 실측은 둘 다 25.0초) — 풀린 시각과
  재연결 백오프에 따라 실행마다 흔들리고, 두 코드 사이 차이는 없다.
- 2026-12-16: typecheck·biome check·lint:deps 통과. `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 768 pass / 0 skip / 0 fail.
- 2026-12-16: 리뷰 반영(수정 요청 2건, 모두 동의).
  1. PING을 기다리는 사이 연결이 이미 끊긴 채 상한이 지나도 닫고 다시 붙는 동작을 테스트로 고정했다(리뷰 탐침 그대로, 바꾸지 않는 쪽).
     FakeClient의 PING 실패는 `connected`를 바꾸지 않아 모든 테스트가 "연결된 채 실패"만 봤고, 실제 구독 연결 BUSY(Bun이 연결을 닫고 PING은 답 없이 상한)가
     이 경로다. 변이 V11 `else if (ping === 'failed' && client.connected) await reopen();` → 1 실패(새 테스트). V1~V10을 테스트 44개 기준으로
     다시 돌려 모두 1개 이상 실패(V3 13, V8 9, V9 19, 나머지는 위 표와 같음).
  2. `incident-response.md` `redis_connection_unresponsive` 행에서 "재시작 직후 LOADING"을 PING 오류 예시에서 빼고
     "끊긴 연결이 5초 안에 다시 붙지 못함" 쪽 예(connect timeout)로 옮겼다. `deployment.md`도 같은 문장을 "서버가 바쁠 때 PING이 실패하는 경우" 목록에서 빼
     목록 아래 단락으로 옮겼다(리뷰 비차단 메모). 복제본 동기화의 LOADING(연결된 채, Redis 문서상 PING 오류)은 목록에 그대로 둔다.
  반영 뒤 typecheck·biome check 통과, `scripts/ci/bff-test-no-skip.sh`: 769 pass / 0 skip / 0 fail.
