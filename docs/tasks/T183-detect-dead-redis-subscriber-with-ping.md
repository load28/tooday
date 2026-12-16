# T183 — Redis 구독 연결이 응답하지 않으면 PING으로 알아차리고 다시 붙는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

Pod 사이 변경 신호와 세션 폐기 알림은 Pod마다 구독 연결 하나로 받는다(`apps/bff/src/platform/redis-sync-broker.ts`, T052 A).
main dc206c2의 5초 점검은 `!subscribed || !connected`일 때만 다시 구독한다. 서버 노드가 교체되거나 네트워크가 끊겨 연결이
반쯤 열린 채 남으면(소켓은 열려 있고 응답만 없음) `connected`는 계속 true라 점검이 아무것도 하지 않는다.
구독 연결은 보내는 것이 없어 TCP도 끊김을 모른다. 52회차 아키텍처 실측: TCP 프록시로 구독 연결만 얼리자
6초 동안 발행 6건을 하나도 받지 못했고 `connected`는 true였다. 그 Pod는 다른 Pod의 신호와 폐기 알림을 영영 받지 못한다.

또 클라이언트가 재시도를 포기했거나 닫힌 뒤에는 `subscribe()`만으로 다시 붙지 않는다(실측). 그래서
`createSyncBroker` 주석의 "클라이언트가 포기하면 점검 주기가 SUBSCRIBE로 다시 연결한다"는 사실과 달랐다.

근거:
- Redis SUBSCRIBE 문서: 구독 상태에서 허용되는 명령에 PING이 있다. Bun Redis 문서: 구독 중인 클라이언트는 구독 메서드와 `ping()`만 받는다.
- AWS ElastiCache 클라이언트 모범 사례(Lettuce): KeepAlive를 켜고 오래된 연결은 닫고 새로 만든다. Bun RedisClient에는
  keepalive 옵션이 없어 애플리케이션 PING이 같은 역할을 한다.

## 작업 내용

1. `redis-sync-broker.ts`
   - `SyncSubscriberClient`에 `ping`·`connect`를 더한다.
   - 점검 주기 본문을 `check()`로: 구독이 빠졌거나 끊겼으면 지금처럼 `resubscribe()`, 아니면 `probe()`.
   - `probe()`는 단일 비행이다(응답을 기다리는 PING이 있으면 그 결과를 함께 기다린다). `doProbe()`는 PING을 응답 상한(5초)으로 기다리고,
     실패하면 브로커가 닫히지 않았을 때만 `sync_broker_heartbeat_failed`(warn, 기존 1분 1회 제한)를 남기고 연결을 닫은 뒤 `resubscribe()`한다.
   - `doResubscribe()` 맨 앞: 연결이 없으면 `connect()`를 응답 상한으로 기다린 뒤 UNSUBSCRIBE → SUBSCRIBE(순서대로).
     연결돼 있으면 건너뛰고, 자동 재연결 중이면 그것을 기다리고, 닫힌 뒤면 새로 붙는다. 실패는 기존 `sync_broker_subscribe_failed`로, 다음 점검에서 다시.
   - 응답 상한 상수 `SUBSCRIBE_TIMEOUT_MS`를 `SUBSCRIBER_RESPONSE_TIMEOUT_MS`로 이름을 바꾸고(연결·SUBSCRIBE·UNSUBSCRIBE·PING 공용),
     시간 초과 오류 문구는 명령 이름을 담는다(`redis subscribe timeout (5000ms)`는 그대로).
   - `createSyncBroker` 주석을 실제 동작에 맞게 고친다.
2. `redis-sync-broker.test.ts`: 테스트 더블(가짜 타이머, 100ms씩 움직이며 그 사이 promise를 흘려보냄) 5개와 실제 Redis 2개를 더한다.
   실제 Redis는 테스트 안의 TCP 프록시(`freezeExisting()`: 그때 열린 연결만 바이트를 버리고 새 연결은 통과)로 구독 연결을 얼린다.
3. 문서: `docs/operations/deployment.md` Redis 절에 복구 동작 한 단락, `docs/security/incident-response.md` 로그 표에 `sync_broker_heartbeat_failed` 한 줄.

바뀌지 않는 것: 서버가 연결을 닫을 때(재시작·CLIENT KILL)의 Bun 자동 재연결 + onconnect 재구독, PING이 정상일 때의 동작(아무 일 없음),
재구독 뒤 따라잡기 신호 1회, 끊긴 사이 놓친 폐기 알림은 되살리지 않음(SSE 핑 세션 확인이 닫음). 발행·캐시용 명령 연결은 범위 밖(52회차 다음 후보 R2).

설계 협의(52회차 아키텍처·개발, 코디네이터 중계):
- PING 직후 서버가 연결을 끊으면 대기 중인 PING이 거절된다. 이때도 같은 경로(닫기 → connect → 재구독)로 처리한다. 닫는 순간 Bun 자동 재연결이 멈추고
  connect()가 한 번 다시 붙으며, onconnect가 함께 불려도 재구독은 단일 비행이라 한 번이다. 예외 분기를 두지 않는다. 이 경우를 실제 Redis 테스트로 고정한다(아키텍처 요청).
- 설계의 `subscribed = false`(PING 실패 직후)는 넣지 않았다. 곧바로 부르는 `doResubscribe()`가 첫 줄에서 같은 값을 쓰고,
  재구독이 이미 진행 중이면 값이 이미 false라 결과가 같다(변이로 확인).

기각한 안:
- PING 실패 때 연결을 닫지 않고 다시 SUBSCRIBE만: 응답하지 않는 연결에는 SUBSCRIBE도 답이 오지 않아 상한 실패만 반복한다.
- 점검과 별도 주기의 심장 박동 타이머: 점검과 같은 일을 두 타이머가 나눠 해 순서를 다시 맞춰야 한다.

## 완료 기준

- [x] PING이 상한 안에 오지 않으면 PING → 닫기 → 연결 → UNSUBSCRIBE → SUBSCRIBE 순서로 복구하고, 경고·복구 로그와 따라잡기 신호 1회
- [x] PING이 정상이면 연결을 건드리지 않고 신호·로그 없음
- [x] PING 응답을 기다리는 동안 점검이 여러 번 돌아도 PING은 하나만
- [x] PING을 기다리는 사이 브로커를 닫으면 다시 붙지 않고 로그도 없음
- [x] 닫힌 연결이면 SUBSCRIBE 전에 먼저 붙이고, 붙지 않으면 SUBSCRIBE 없이 실패를 남긴 뒤 다음 점검에서 다시
- [x] 실제 Redis: 얼린 구독 연결을 약 5초 상한 뒤 복구, 복구 뒤 발행이 정확히 1번 도착, 옛 연결이 서버 구독자 수에서 빠짐
- [x] 실제 Redis: PING을 기다리는 사이 `CLIENT KILL TYPE pubsub` → 폐기 알림 정확히 1번, `PUBSUB NUMSUB` 1, 경고·복구 로그 각 1번
- [x] 변이가 모두 실패한다(동치 변이 셋은 작업 로그에 이유와 함께)
- [x] typecheck·biome·lint:deps·bff 전체 테스트(실제 PostgreSQL·Redis, skip 0)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(52회차). 개발 설계 동의.
- 2026-12-16: 구현. 로컬 Redis 7(저장소 밖 /tmp), `bun test src/platform/redis-sync-broker.test.ts` 23 pass / 0 fail(3회 반복).
  가짜 타이머 테스트는 점검 시각(3·6·9초)과 PING 상한이 끝나는 시각(8초)이 겹치지 않는 주기를 써서, 같은 시각 두 타이머의 순서에 기대지 않는다.
  변이(괄호는 실패 테스트 수): PING 확인 없음(6), 실패 때 닫지 않음(2), 연결 안 함(4), PING 상한 제거(2), PING 단일 비행 제거(2),
  닫힘 검사 제거(1), PING 실패 뒤 재구독을 다음 점검에 맡김(1), 경고 로그 없음(3), 연결을 기다리지 않음(동시, 2),
  연결·SUBSCRIBE를 Promise.all로(2), 재구독 단일 비행 제거(4, KILL 테스트 포함), 재구독 때 UNSUBSCRIBE 생략(4).
  동치 변이: `await this.resubscribe()` → `void`(PING 단일 비행이 먼저 풀려도 다음 점검은 진행 중인 재구독을 함께 기다린다),
  PING 실패 직후 `subscribed = false` 추가(위 협의 참고). 둘 다 0 실패.
- 2026-12-16: 리뷰 반영(PR #195 리뷰·아키텍처 대조). 세 번째 동치 변이를 기록한다: `doResubscribe()`의 `if (!connected)` 조건을 빼고
  항상 `connect()`를 부르면 0 실패다. Bun `connect()`는 이미 붙은 연결에서 아무것도 하지 않아(52회차 실측 4) 동작이 같다.
  Bun 문서가 이 동작을 보장하지 않으므로 조건은 그대로 둔다. 코드 변경 없음.
  `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis): 705 pass / 0 skip / 0 fail. typecheck·biome·lint:deps 통과.
