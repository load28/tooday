# T189 — 동기화 구독 연결도 명령 연결과 같은 점검 장치를 쓴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

구독 연결과 명령 연결이 같은 생존 점검(5초마다 PING, 5초 상한, 실패면 닫고 다시 붙기)을 따로 구현했다.

- T183 `apps/bff/src/platform/redis-sync-broker.ts`의 `check`·`probe`·`doProbe`·`probing` — 실패면 `sync_broker_heartbeat_failed`(이름별 1분 1줄),
  닫고 `resubscribe()`.
- T184 `apps/bff/src/platform/redis/heartbeat.ts`의 `startHeartbeat` — 같은 값, 실패면 `redis_connection_unresponsive`(상태 전이 1줄),
  닫고 `connect()`, 다시 응답하면 `redis_connection_recovered`.

같은 일을 두 장치가 하고 로그 방식도 달라, 운영자는 연결 하나를 두 가지 방식으로 읽어야 했다.

근거:
- 사례: redis-py 5.2.1 `redis/client.py` `PubSub.check_health`(884~893행)는 명령 연결과 같은 설정 `health_check_interval`로 PubSub 연결에도 PING을
  보낸다. 점검 장치 하나가 두 종류 연결을 같이 맡는다.
- 55회차 아키텍처 실측(Bun 1.4.4, redis-server 7.0.15): 구독 상태에서 `ping()`은 정상 이행한다. 닫힌 클라이언트의 겹친 `connect()`는 같은 promise를
  돌려준다. `close()` 뒤 `connect()`도 `onconnect`를 부른다. 재구독과 PING을 300번 겹쳐도 실패 0. PING 대기 중 `close()`면 PING이 거절된다.
  `createRedisClient`의 Proxy로는 `onconnect` 대입이 던진다 → 브로커가 날 클라이언트에 `startHeartbeat`를 붙인다.

## 작업 내용

1. `redis-sync-broker.ts`
   - 지움: `probing`, `probe()`, `doProbe()`, `SyncBrokerWarning`의 `'sync_broker_heartbeat_failed'`.
   - `start()`가 `startHeartbeat(subscriber, { name: 'sync-subscribe', logger, intervalMs: checkIntervalMs, timeoutMs: SUBSCRIBER_RESPONSE_TIMEOUT_MS })`를
     붙인다. 구독 연결의 응답 상한(연결·SUBSCRIBE·UNSUBSCRIBE·PING)이 한 상수에 묶인다. 생성자가 아니라 start에서 연다(브로커 타이머와 같음).
   - 구독이 살아 있다는 정의를 `subscriptionLive`(`subscribed && connected`) 하나로 두고 `check()`·`close()`·`isSubscribed`가 같이 쓴다.
     heartbeat가 연결을 닫으면 브로커 플래그와 상관없이 서버 쪽 구독도 사라지기 때문이다(리뷰 지적).
   - `check()`는 구독 상태만 본다: 구독이 살아 있으면 할 일 없음, 아니면 `resubscribe()`. `!connected`를 남겨 끊긴 동안
     `sync_broker_subscribe_failed`가 분당 남는 T186 신호(경보 권장)를 지킨다. 연결 시도는 heartbeat와 겹쳐도 Bun이 하나로 합친다(실측 2).
   - `close()`는 unsubscribe·close 전에 heartbeat를 멈춘다. UNSUBSCRIBE를 기다리는 동안 PING 상한이 지나도 다시 붙지 않는다.
     구독이 살아 있지 않으면(연결이 닫혀 있으면) UNSUBSCRIBE를 보내지 않는다. 닫힌 연결의 UNSUBSCRIBE는 다시 붙기를 기다리다 상한까지 간다.
   - onconnect, `resubscribe`, `doResubscribe`는 그대로. 반쯤 열린 연결: heartbeat PING 상한 초과 → `redis_connection_unresponsive{connection:'sync-subscribe'}`
     → `close()` → `connect()` → onconnect → 재구독(`sync_broker_resubscribed`, 따라잡기 신호 1회) → 다음 PING에 `redis_connection_recovered`.
     구독 연결이 받는 명령 순서는 main과 같다: ping, close, connect, unsubscribe, subscribe.
2. `heartbeat.ts`·`client.ts`는 주석만(점검 대상에 구독 연결 포함).
3. 문서: `docs/operations/deployment.md` 구독 연결 절·"연결마다 로그 2줄" 문장·경보 권장, `docs/security/incident-response.md` 운영 로그 표
   (`sync_broker_heartbeat_failed` 행 삭제, `redis_connection_unresponsive` 대상에 `sync-subscribe`, 표 아래 단락).

기각: 구독 연결을 `createRedisClient`로 만드는 형태 — Proxy set 트랩이 `onconnect` 대입을 막는다(실측 6). 이를 위해 Proxy를 고치는 것은 목적 밖이다.

### 상태 × 사건 × 남는 로그 (구독 연결)

| 상황 | 구독 연결이 받는 것 | main 로그 | T189 뒤 로그 | 테스트 |
| --- | --- | --- | --- | --- |
| 평상시 | 주기마다 ping | 없음 | 없음 | PING이 바로 오면 |
| 반쯤 열림, 다시 붙음 | ping, close, connect, unsubscribe, subscribe | heartbeat_failed, resubscribed | unresponsive(sync-subscribe), resubscribed, 다음 PING에 recovered | PING이 상한 안에 오지 않으면, 실제 Redis 프록시 |
| PING 오류 답(테스트 더블, BUSY 오류) | 위와 같음 | heartbeat_failed, resubscribed | unresponsive(message에 BUSY), resubscribed | PING이 오류로 답하면 |
| 실제 Lua BUSY(14초) | PING이 BUSY 오류 없이 멈춤 | 미실측 | unresponsive(ping timeout), subscribe_failed(Connection closed), BUSY 중 다시 붙으며 recovered, BUSY 끝난 뒤 점검에 resubscribed | 실측(아래) |
| 긴 명령(DEBUG SLEEP 9) | ping 멈춤, 다시 붙음 | 미실측 | unresponsive, resubscribed, 다음 PING에 recovered | 실측(아래) |
| 반쯤 열림, 다시 못 붙음 | ping, close, connect(멈춤) | heartbeat_failed, subscribe_failed(분당) | unresponsive 1줄, subscribe_failed(분당) | PING이 상한을 넘긴 뒤 다시 붙지 못하면 |
| Redis 정지(소켓 닫힘 보임) | connect(멈춤) | subscribe_failed(분당) | subscribe_failed(분당) + unresponsive 1줄, 복구 때 resubscribed + recovered | 실측(아래) |
| 기동 때 Redis 없음, 구독 시도가 기다리는 중에 붙음 | connect, subscribe | subscribe_failed(분당) | subscribe_failed + unresponsive 1줄, 붙는 즉시 기다리던 구독이 이어지고 recovered(첫 구독이라 resubscribed 없음) | 기동 때 연결이 없으면 |
| 기동 때 구독 시도가 상한으로 끝난 뒤 다음 점검 전에 붙음 | connect, (다음 점검) subscribe | subscribe_failed | subscribe_failed, 다음 점검 주기에 구독(resubscribed 없음) | 기동 때 구독 시도가 상한으로 끝난 뒤 |
| heartbeat가 닫은 뒤 다시 붙기 전 브로커 닫힘 | ping, close, connect, close | — | unresponsive 1줄, 닫기는 바로 끝남(UNSUBSCRIBE 없음) | heartbeat가 연결을 닫은 뒤 다시 붙기 전에 닫으면 |
| PING 기다리는 중 브로커 닫힘 | ping, unsubscribe, close | 없음 | 없음 | PING을 기다리는 사이 닫으면, PING과 UNSUBSCRIBE가 모두 답하지 않는 채 닫는 동안 |
| PING 기다리는 중 서버가 연결 끊음 | 재구독 한 번 | heartbeat_failed, resubscribed | unresponsive, resubscribed, recovered | 실제 Redis CLIENT KILL |
| start 전 | 없음 | 없음 | 없음 | start 전에는 |

바뀌는 것: 점검 실패 로그 이름과 방식(1분 1줄 → 상태 전이 1줄), 복구 info 한 줄 추가, 소켓이 닫혀 보이는 정지에서 unresponsive 한 줄 추가.
알아차리는 시간(주기 5초 + 상한 5초, 늦어도 약 10초)은 같다.

## 완료 기준

- [x] 브로커에 자체 PING 점검·`sync_broker_heartbeat_failed`가 남지 않음: `grep -rn "heartbeat_failed" apps/bff/src`와
  `grep -n "doProbe\|probing\|ping()" apps/bff/src/platform/redis-sync-broker.ts` 출력 없음
- [x] 상태표 행마다 테스트 하나 이상(정지 행은 실측)
- [x] 변이 모두 1개 이상 실패
- [x] typecheck·biome lint·format, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(55회차 R3). 개발 설계 동의.
- 2026-12-16: 구현. 테스트 더블 `FakeSubscriber`를 Bun처럼 바꿨다: 겹친 `connect()`는 진행 중인 시도 하나를 같이 기다리고(이벤트도 한 번),
  이미 붙어 있으면 바로 이행한다(실측 2). 멈춘 시도를 붙이는 `allowConnect()`, 오류로 답하는 PING(`pingError`), 답하지 않는 UNSUBSCRIBE(`unsubscribeResponds`)를 더했다.
  로컬 Redis 7.0.15(저장소 밖 /tmp, 저장 끔)에서 `bun test src/platform/redis-sync-broker.test.ts` 30 pass / 0 fail(3번 반복 같은 결과).
  실제 Redis 테스트 두 개는 회복 줄을 `waitFor`로 기다린 뒤 로그 배열 전체를 값으로 비교한다(시각 경주 없음).
- 2026-12-16: Redis 정지 실측. 실제 `createSyncBroker` 두 개(a, b)를 띄우고 5초에 `redis-cli shutdown nosave`, 25초에 다시 띄웠다(데이터 /tmp).
  T189:
  ```
  10.0s a warn redis_connection_unresponsive {"connection":"sync-publish","message":"redis connect timeout (5000ms)"}
  10.0s a warn sync_broker_subscribe_failed {"message":"redis connect timeout (5000ms)","suppressed":0}
  10.0s a warn redis_connection_unresponsive {"connection":"sync-subscribe","message":"redis connect timeout (5000ms)"}
  10.0s b warn redis_connection_unresponsive {"connection":"sync-publish","message":"redis connect timeout (5000ms)"}
  10.0s b warn sync_broker_subscribe_failed {"message":"redis connect timeout (5000ms)","suppressed":0}
  10.0s b warn redis_connection_unresponsive {"connection":"sync-subscribe","message":"redis connect timeout (5000ms)"}
  26.2s b info redis_connection_recovered {"connection":"sync-subscribe"}
  26.2s b info redis_connection_recovered {"connection":"sync-publish"}
  26.2s a info redis_connection_recovered {"connection":"sync-subscribe"}
  26.2s a info redis_connection_recovered {"connection":"sync-publish"}
  26.2s b info sync_broker_resubscribed {"channel":"sync"}
  26.2s a info sync_broker_resubscribed {"channel":"sync"}
  ```
  main(같은 절차): `sync-subscribe` 두 줄(unresponsive·recovered)만 없고 나머지는 같다. 상태표 "Redis 정지" 행과 맞는다.
- 2026-12-16: 변이 10개 모두 1개 이상 실패(스크립트는 저장소 밖, 테스트 30개 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | R1 start에서 heartbeat를 안 붙임 | 11 | PING 무응답·오류 답·기동 때 연결 없음, 실제 Redis 둘 |
  | R2 close에서 heartbeat를 안 멈춤 | 2 | PING 기다리는 중 닫기, 닫는 동안 PING 상한 |
  | R3 옛 PING 점검을 check에 남김(점검 둘) | 10 | PING이 바로 오면(ping 두 배) 외 |
  | R4 check에서 `!connected` 조건 삭제 | 1 | PING 상한 뒤 다시 붙지 못하면(subscribe_failed 없음) |
  | R5 이름 `sync-publish` | 2 | PING 무응답·오류 답(connection 필드) |
  | R6 `intervalMs` 안 넘김(기본 5초) | 9 | PING이 바로 오면(3초에 ping 없음) 외 |
  | R7 `timeoutMs: 1_000` | 6 | PING 무응답(8초 전 close) 외 |
  | R8 onconnect 재구독 제거 | 9 | 재연결 신호, PING 무응답(unsubscribe·subscribe 없음) 외 |
  | R9 heartbeat를 생성자에서 시작 | 1 | start 전에는 PING을 보내지 않는다 |
  | R10 heartbeat를 unsubscribe·close 뒤에 멈춤 | 1 | 닫는 동안 PING 상한이 지나도 다시 붙지 않는다 |

  R9와 R10은 처음 테스트로는 살아남았다. R9는 start 전 동작을 보는 테스트가 없었다 → "start 전에는 PING을 보내지 않는다"를 더했다.
  R10은 PING 대기 중 닫기에서 `close()`가 PING을 동기로 거절하고 거절 처리는 다음 마이크로태스크라 그 사이 `stop()`이 먼저 돌아 같아 보였다.
  UNSUBSCRIBE가 답하지 않아 닫기가 5초 기다리는 동안 PING 상한이 지나는 경우에는 다르다(멈추지 않은 heartbeat가 경고를 남기고 연결을 다시 연다)
  → 그 경우를 테스트로 더했다. 짝 분리(교훈 2): 경고 이름 셋 중 점검 실패는 이제 다른 장치라 창을 공유할 수 없다. T186의 발행·구독 분리 테스트는 그대로 통과한다.
- 2026-12-16: typecheck·biome lint·format 통과. `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 751 pass / 0 skip / 0 fail.
- 2026-12-16: 리뷰·아키텍처 대조 반영. 구독이 살아 있다는 정의를 하나로(`subscriptionLive`) 모으고 `close()`·`isSubscribed`도 쓰게 했다.
  테스트 두 개를 더했다: heartbeat가 닫은 뒤 다시 붙기 전 닫기(시간을 움직이지 않고 끝나고 UNSUBSCRIBE 없음), 기동 때 구독 시도가 상한으로 끝난 뒤
  다음 점검 전에 붙는 경우(5.5초 붙음·미구독, 6초 점검에 구독, resubscribed 없음). 테스트 32개, 3번 반복 32 pass / 0 fail.
  추가 변이(모두 1개 이상 실패, 기존 R1~R10도 32개 기준으로 다시 돌림):

  | 변이 | 실패 수 |
  | --- | --- |
  | R1 | 13 |
  | R2 | 2 |
  | R3 (`subscriptionLive` 기준) | 11 |
  | R4 getter가 `subscribed`만 봄 | 2 |
  | R5 | 2 |
  | R6 | 11 |
  | R7 | 7 |
  | R8 | 9 |
  | R9 | 2 |
  | R10 | 1 |
  | R11 close만 옛 조건(`subscribed`) | 1 |
  | R12 check만 옛 조건 | 1 |
  | R13 isSubscribed만 옛 플래그 | 1 |

  서버가 바쁠 때 실측(로컬 Redis 7.0.15, 실제 `createSyncBroker`, 리뷰가 쓴 추적 스크립트):
  ```
  Lua 14초:   4.3s 시작 / 10.3s unresponsive(sync-subscribe, redis ping timeout (5000ms)) / 10.3s subscribe_failed(Connection closed)
              / 15.3s recovered(아직 BUSY) / 17.9s BUSY 끝 / 25.3s resubscribed
  DEBUG SLEEP 9: 4.3s 시작 / 10.3s unresponsive / 13.3s resubscribed / 13.3s 끝 / 15.3s recovered
  ```
  구독 연결의 PING은 Lua BUSY에도 BUSY 오류를 받지 않고 멈춘다. 다시 붙는 순간 recovered가 남으므로 구독 복구는 resubscribed로 본다 — deployment.md·incident-response.md에 그 범위를 적었다.
- 2026-12-16: 반영 뒤 typecheck·biome lint·format·lint:deps 통과. `scripts/ci/bff-test-no-skip.sh`(main T188 머지 포함): 759 pass / 0 skip / 0 fail.
