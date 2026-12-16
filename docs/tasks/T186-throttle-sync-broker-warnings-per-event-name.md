# T186 — 동기화 브로커 경고 로그를 이름마다 따로 1분 1회로 남긴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/redis-sync-broker.ts`의 `logError`는 경고 세 개(`sync_broker_publish_failed`·`sync_broker_subscribe_failed`·
`sync_broker_heartbeat_failed`)를 1분 창 하나(`lastErrorLogAt`·`suppressedErrors`)로 제한했다. 이름과 상관없이 1분에 한 줄만 찍히고,
나머지는 그 줄의 `suppressed`에 섞여 세어졌다. 제한은 같은 사건의 반복을 줄이는 장치인데, 원인이 다른 사건까지 지웠다(52회차 다음 후보).

54회차 아키텍처 실측(실제 `createSyncBroker`, 로컬 redis-server 7.0.15를 저장소 밖에서, `redis-cli shutdown nosave` 뒤 0.5초마다 `notify` 20초):
main에서는 `sync_broker_publish_failed` 1줄과 T184의 `redis_connection_unresponsive {connection: sync-publish}`만 남았다.
구독 연결은 5초마다 다시 붙으려다 실패하지만 `sync_broker_subscribe_failed`는 같은 1분 창이라 찍히지 않았다. 구독 연결은
`createRedisClient`로 만들지 않아 T184 로그도 없다. 그래서 "다른 인스턴스의 신호를 받지 못한다"(구독 끊김)를 로그로 알 수 없었다.

근거:
- OWASP Logging Cheat Sheet "Event attributes": 이벤트마다 무엇이 일어났는지(type) 식별돼야 한다. 공유 창은 둘째 type을 통째로 지운다.
- 저장소 선례: `rate-limit/create.ts`의 `throttleBackendErrorLog`(이벤트 하나, `now` 주입)와 같은 모양을 이벤트 이름별로 넓힌다.

## 작업 내용

1. 새 `apps/bff/src/platform/log-throttle.ts` — `createThrottledWarn<Event>({ logger, intervalMs = 60_000, now = Date.now })`.
   - 이름마다 창과 건너뛴 횟수를 따로 둔다(`Map<Event, { loggedAt, suppressed }>`).
   - 의미는 지금 브로커·`throttleBackendErrorLog`와 같다: 첫 호출은 바로 찍힌다, 창은 마지막으로 찍은 시각부터 잰다(건너뛴 호출로 늘지 않음),
     경계는 `<`(정확히 intervalMs 뒤 호출은 찍힘), `suppressed`는 그 이름이 지난 줄 뒤 건너뛴 횟수이고 찍은 뒤 0.
   - `suppressed`를 호출자 필드 뒤에 펼쳐 도구가 센 값이 이긴다. JSON 키 순서가 `{suppressed, message}`에서 `{message, suppressed}`로 바뀌지만 값은 같다.
   - Map 크기는 Event 타입(코드가 정한 상수의 합집합)으로 묶인다. 사용자 입력을 이름으로 넘기지 않는다(주석).
   - `platform/logging.ts`에 넣지 않는다: logging.ts는 로거·요청 미들웨어 담당이고 이 도구는 그 위의 정책이다.
2. `redis-sync-broker.ts`: `ERROR_LOG_INTERVAL_MS`·`lastErrorLogAt`·`suppressedErrors`를 지우고 `logError`가 도구를 부른다.
   이름은 `SyncBrokerWarning` 합집합 타입으로 좁힌다. 호출부 3곳(publish·doProbe·doResubscribe)과 `sync_broker_resubscribed`(info, 제한 없음)는 그대로.
   `RedisSyncBrokerDeps`에 `now`를 더하지 않는다 — 시간 경계는 도구 테스트가 주입한 `now`로 보고, 브로커 테스트는 같은 시각 안의 이름 구분만 본다.
3. `docs/security/incident-response.md` 운영 로그 표: 두 행을 "이름마다 1분 1회"로, 구독 실패와 발행 실패의 뜻을 나누고, `suppressed`의 뜻과 T186 전 동작을 표 아래에 한 단락.
   `grep -rn "sync_broker" docs README.md`로 다른 문서를 확인했다. `deployment.md`에는 "1분"·"함께" 표현이 없고, T067·T183 태스크 문서의 문장은 그때의 기록이라 고치지 않는다.
4. `docs/operations/deployment.md` "경보 권장" 로그 이벤트에 `sync_broker_subscribe_failed`를 더한다(리뷰·아키텍처 합의). 이 변경 뒤에야 구독 실패가
   발행 실패와 따로 보이는 신호가 되기 때문이다. `sync_broker_heartbeat_failed`는 넣지 않는다: 복구되면 `sync_broker_resubscribed`가 뒤따르고,
   복구에 실패하면 재구독의 connect 실패가 `sync_broker_subscribe_failed`를 남기므로 그 하나로 충분하다.

손대지 않음: `rate-limit/create.ts`, `session-cutoff-cache.ts`, `index.ts`(55회차 후보 L2 2차), `redis/heartbeat.ts`(상태가 바뀔 때만 찍는 전이 로그라 제한 대상 아님).

### 상태 × 사건 × 남는 로그

| 장애 모습 | T186 전 | T186 뒤 |
| --- | --- | --- |
| Redis 정지(발행·구독 둘 다 실패) | 먼저 난 이름 1줄/분(보통 `publish_failed`), 나머지는 그 줄의 `suppressed`에 섞여 셈 | `publish_failed`·`subscribe_failed` 각자 1줄/분, `suppressed`는 이름별 |
| 발행 연결만 멈춤(구독 정상) | `publish_failed` 1줄/분 | 같음 |
| 구독 연결만 반쯤 열림 | `heartbeat_failed` 1줄, 재구독 실패면 `subscribe_failed`는 가려짐 | 둘 다 각자 1줄/분 |
| 같은 이름 반복 | 1줄/분 + suppressed | 같음 |

로그량: 장애 한 번에 인스턴스마다 최대 분당 3줄(이전 1줄). 이름이 3개로 고정이라 더 늘지 않는다.

## 완료 기준

- [x] 브로커에 시간·카운터 상태가 남지 않는다(도구만 가짐)
- [x] 도구: 첫 호출, 창 경계, 이름 독립, 찍은 뒤 0, 찍은 시각 기준 창, 호출자 필드 전달, 도구 값이 호출자 suppressed를 이김, intervalMs
- [x] 브로커: 구독·발행 실패가 같은 순간 각자 1줄, 발행 실패 뒤 점검 실패도 1줄, 점검 실패 뒤 재구독 실패도 1줄, 같은 이름 반복은 1줄(필드 값 비교)
- [x] 기존 브로커 테스트(실제 Redis 포함) 그대로 통과
- [x] 변이가 모두 실패한다
- [x] typecheck·biome·lint:deps·bff 전체 테스트(실제 PostgreSQL·Redis, skip 0)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(54회차). 개발 설계 동의.
- 2026-12-16: 구현. 로컬 Redis 7.0.15(저장소 밖 /tmp, 저장 끔)에서 `bun test src/platform/log-throttle.test.ts src/platform/redis-sync-broker.test.ts` 34 pass / 0 fail.
  실제 `createSyncBroker`로 아키텍처 실측 1을 다시 돌렸다(Redis 정지 뒤 0.5초마다 `notify` 20초):
  ```
  1.5s warn sync_broker_publish_failed {"message":"redis publish timed out after 1000ms","suppressed":0}
  10.0s warn redis_connection_unresponsive {"connection":"sync-publish","message":"redis connect timeout (5000ms)"}
  10.0s warn sync_broker_subscribe_failed {"message":"redis connect timeout (5000ms)","suppressed":0}
  ```
  main에서는 셋째 줄이 없다(아키텍처 실측 1).
- 2026-12-16: 변이 13개 모두 1개 이상 실패(스크립트는 저장소 밖).

  | 변이 | 실패하는 테스트 |
  | --- | --- |
  | 도구가 이름을 무시하고 창 하나 | 도구 이름 독립, 브로커 구독·발행 동시, 발행 뒤 점검 |
  | 창은 이름별이지만 suppressed 하나 공유 | 도구 이름 독립 |
  | 찍은 뒤 suppressed를 0으로 안 돌림 | 도구 찍은 뒤 0 |
  | 경계 `<` → `<=` | 도구 창 경계, intervalMs |
  | 건너뛸 때도 loggedAt 갱신(미끄러지는 창) | 도구 찍은 시각 기준 창 |
  | 처음 loggedAt을 0으로(now=0 첫 호출 건너뜀) | 도구 첫 호출 외 |
  | 호출자 필드를 버림 | 도구 첫 호출·필드 전달, 브로커 같은 이름 반복 |
  | suppressed +1 어긋남 | 도구 창 경계 외 |
  | `{ suppressed, ...fields }` 순서 | 도구 suppressed 이김 |
  | 브로커가 main의 공유 창 | 브로커 구독·발행 동시, 발행 뒤 점검 |
  | 점검 경로가 `subscribe_failed` 이름 | 브로커 발행 뒤 점검, T183 테스트(더블·실제 Redis) |
  | 발행 경로가 `subscribe_failed` 이름 | 브로커 구독·발행 동시 외 |
  | logError가 호출마다 새 도구(제한 없음) | 브로커 같은 이름 반복 |
  | 절반: 발행만 따로, 구독·점검은 창 하나 공유(리뷰 M14) | 브로커 점검 뒤 재구독 실패 |

  처음 두 변이가 살아남았다. "suppressed 하나 공유"는 이름 독립 테스트에서 둘째 이름이 창 안에서 건너뛴 적이 없어 값이 우연히 같았다 →
  둘째 이름도 한 번 건너뛰게 해 `a: 3`, `b: 1`로 나뉘게 했다. "`{ suppressed, ...fields }` 순서"는 지금 호출자가 suppressed를 넘기지 않아
  브로커에서는 관찰되지 않지만, 공용 도구의 타입은 호출자가 suppressed를 넘기는 것을 막지 않으므로 도구 API에서 관찰된다 →
  "호출자가 suppressed를 넘겨도 도구가 센 값이 실린다" 테스트로 계약을 고정했다. 동치 변이 없음.
- 2026-12-16: typecheck·biome·lint:deps 통과. `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 747 pass / 0 skip / 0 fail.
- 2026-12-16: 리뷰 반영. 리뷰가 넣은 변이 16개 중 "발행만 따로 세고 구독 실패와 점검 실패는 창 하나를 공유"하는 절반 수정(M14)이 모든 테스트를 통과했다.
  위 상태 표 3행(구독 연결만 반쯤 열림)을 지키는 테스트가 없었기 때문이다 → "구독 연결 점검이 실패한 뒤 다시 붙지 못하면 점검 실패와 구독 실패가
  각자 한 줄씩 남는다"를 더했다(가짜 타이머: PING 무응답 5초 → `heartbeat_failed`, 재구독 connect 무응답 5초 → `subscribe_failed`, 로그 배열 값 비교).
  M14를 직접 넣어 이 테스트만 실패하는 것을 확인했다(34 pass / 1 fail), 되돌리면 35 pass / 0 fail.
  아키텍처·리뷰 합의로 `deployment.md` 경보 권장에 `sync_broker_subscribe_failed`를 더했다(작업 내용 4).
