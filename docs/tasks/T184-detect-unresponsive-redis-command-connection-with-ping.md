# T184 — Redis 명령 연결이 응답하지 않으면 PING으로 알아차리고 다시 붙는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

앱이 여는 Redis 명령 연결(세션 cutoff 캐시·리프레시 토큰·레이트 리밋·SSE 슬롯·동기화 발행, 운영 명령 `revoke-sessions`)은
`apps/bff/src/platform/redis/client.ts`의 `createRedisClient`가 만든다. 명령마다 1초 응답 상한(T065)은 있지만, 연결이 반쯤 열린 채
남으면(서버는 살아 있지만 중간 장비가 패킷을 버림) `connected`는 계속 true이고 모든 명령이 1초 상한 오류로 실패한다.
구독 연결은 T183이 PING 점검으로 다루지만 명령 연결은 범위 밖이었다(52회차 다음 후보 R2).

53회차 아키텍처 실측(로컬 redis-server 7.0.15, Bun 1.4.4, iptables로 양방향 DROP): 1초마다 GET을 보내자 약 938초(15.6분) 뒤에야
Bun이 연결 닫힘을 봤고, 그 전 468번 GET이 모두 1초 상한 오류였다. Linux `tcp_retries2` 기본 15와 맞는 값이다. 그동안 그 Pod의
인증 확인·리프레시·레이트 리밋·SSE 슬롯·동기화 발행이 계속 실패한다.

근거:
- redis.io redis-py 운영 가이드 "Health checks": 연결이 일정 시간 놀면 PING을 보내 응답을 확인한다.
- AWS ElastiCache 클라이언트 모범 사례(Lettuce): KeepAlive를 켜고 오래된 연결은 닫고 새로 만든다. Bun RedisClient에는 keepalive 옵션이
  없다(bun.com/docs/runtime/redis 옵션 목록) → 애플리케이션 PING이 같은 역할을 한다.
- Bun `idleTimeout`은 쓰지 않는다: 트래픽이 없는 건강한 연결도 시간이 되면 닫고, 그 뒤 명령은 `connect()`를 부를 때까지 즉시 실패한다(실측).

## 작업 내용

1. 새 `platform/redis/heartbeat.ts` — `startHeartbeat(client, { name, logger, intervalMs = 5_000, timeoutMs = 5_000 })`.
   - 점검 주기마다 점검 하나(진행 중이면 새로 시작하지 않는다). 타이머는 `unref`.
   - 연결돼 있으면 PING을 5초 상한으로 기다린다. 상한 안에 답하지 않거나 오류로 답하면(예: BUSY) `close()` 직후 같은 흐름에서 `connect()`를 5초 상한으로 기다린다
     (실측: `close()` 뒤 `connect()` 전에 보낸 명령은 즉시 실패하고, `connect()`를 부른 뒤의 명령은 새 연결을 기다린다).
     이 connect 실패는 삼키고 다음 점검의 끊긴 연결 경로가 이어받는다.
   - 끊겨 있으면 PING 대신 `connect()`를 5초 상한으로 기다린다(Bun 자동 재연결 중이면 그것을 기다린다). 실패해도 닫지 않는다.
   - 로그는 상태가 바뀔 때만: 멈춤을 알아차리면 `redis_connection_unresponsive`(warn, `connection`·`message`) 1번,
     다시 응답하면 `redis_connection_recovered`(info, `connection`) 1번.
   - `stop()` 뒤에는 기다리던 점검이 끝나도 닫기·연결·로그를 하지 않는다.
   - PING은 감싸지 않은 원래 클라이언트로 보낸다 — 명령 상한(1초)이 아니라 점검 상한(5초)이라 바쁜 서버의 느린 응답을 끊김으로 보지 않는다.
2. `client.ts`
   - `createRedisClient(url, { name, logger, commandTimeoutMs })`: 원래 클라이언트에 점검을 붙이고,
     `withCommandTimeout(client, timeoutMs, { onClose: heartbeat.stop })`로 감싸 돌려준다.
   - `withCommandTimeout`에 `onClose`: close를 부르면 onClose를 먼저 부른 뒤 원래 연결을 닫는다. 연결 수명 메서드 처리가 이미 이 Proxy에 있다.
   - `createRedisConnections(url, { logger })`, `open(name)`. 구독 연결은 이 함수로 만들지 않는다(주석에 경계 한 줄).
3. 호출부: `index.ts` (`session-cutoff`·`refresh-tokens`·`rate-limit`·`sse-slots`), `redis-sync-broker.ts`의 발행 연결(`sync-publish`, 그 밖은 그대로),
   `revoke-user-sessions.ts`(`revoke-sessions`).
4. `platform/redis/testing.ts`: `startFreezableProxy`를 `redis-sync-broker.test.ts`에서 옮겨 공용 테스트 도구로. 기존 동작은 그대로이고
   지금 열린 연결 수를 돌려주는 `openConnections()`와, 열린 연결의 요청을 붙잡았다가 풀 때 보내는 `holdExisting()`(응답이 늦는 서버)을 더한다.
5. 문서: `docs/operations/deployment.md` Redis 절(T183 단락 마지막 문장을 바꾸고, 경보 권장 로그에 `redis_connection_unresponsive`),
   `docs/security/incident-response.md` 운영 로그 표에 두 줄.

### 상태 × 사건 × 그 사이 명령이 받는 오류

| 명령 연결 상태 | T184 전 | T184 뒤 | 그 사이 명령 |
| --- | --- | --- | --- |
| 서버가 닫음(재시작·CLIENT KILL) | Bun 자동 재연결 | 같음. 재연결이 5초 넘게 걸리면 unresponsive 1줄, 붙으면 recovered 1줄 | 같음 |
| 반쯤 열림(서버 살아 있지만 닿지 않음) | OS 재전송 한도(실측 약 15.6분)까지 모든 명령 1초 상한 오류 | 늦어도 약 10초(점검 5 + PING 5) 안에 close → connect | 감지 전 1초 상한 오류, close 순간 대기 명령은 연결 닫힘 오류, 새 연결 대기 중 1초 넘으면 상한 오류 |
| 반쯤 열림 + 서버 사라짐 | 위와 같음 | close 뒤 connect가 5초 상한 실패, 다음 점검부터 connect 경로, 서버가 오면 recovered | 1초 상한 오류 |
| 바쁜 서버: Lua가 `busy-reply-threshold`(기본 5초)를 넘김, 재시작 직후 LOADING | BUSY·LOADING 오류 | PING이 오류로 답함 → close → connect → 풀리면 recovered. 로그 2줄 | 오류(닫는 순간 기다리던 명령은 연결 닫힘 오류) |
| 바쁜 서버: `KEYS` 같은 긴 명령 | 1초 넘게 기다린 명령은 상한 오류 | PING을 보낸 뒤 5초 넘게 이어질 때만 PING 상한 실패 → close → connect → recovered. 로그 2줄 | 같음(닫는 순간 기다리던 명령은 연결 닫힘 오류) |
| PING 정상 | — | 아무 일 없음 | — |

비용: Pod마다 명령 연결 5개 × 5초에 PING 1번 = 초당 1번. 운영 명령은 짧게 끝나고 finally에서 close → 점검도 멈춘다.

기각한 안:
- Bun `idleTimeout`: 놀고 있는 정상 연결까지 끊어 재연결을 앱이 해야 하므로 점검과 이중 장치가 된다(실측).
- `class extends RedisClient`로 close 재정의: 1.4.4에서 동작하지만 Bun이 네이티브 클래스 상속을 문서로 약속하지 않는다.
- PING을 명령 상한(1초) 클라이언트로: 바쁜 서버에서 1초 넘는 정상 응답을 끊김으로 본다.

## 완료 기준

- [x] PING이 상한 안에 오지 않거나 오류로 오면 닫고 바로 다시 붙으며, 연결 이름과 함께 warn 1줄
- [x] PING이 정상이면 연결을 그대로 두고 로그 없음
- [x] 응답을 기다리는 점검이 있으면 PING을 겹쳐 보내지 않고, 다시 붙는 동안에도 connect를 겹쳐 보내지 않음
- [x] 상태가 바뀔 때만 로그(멈춤 이어져도 warn 1, 다시 응답하면 info 1)
- [x] 끊긴 연결이면 PING 대신 connect, 실패해도 닫지 않고 다음 점검에서 다시
- [x] 멈춘 뒤에는 기다리던 점검이 실패하거나 늦게 답해도 닫기·연결·로그 없음
- [x] close는 onClose를 먼저 한 번 부른 뒤 원래 연결을 닫음
- [x] 실제 Redis: 닫은 연결을 점검이 다시 붙이지 않음, 얼린 명령 연결을 새로 붙여 명령이 다시 성공하고 옛 연결이 프록시에서 사라짐,
      응답하는 연결은 바꾸지 않음, 응답이 약 2초 늦어도 끊김으로 보지 않음(붙잡은 바이트가 있었음),
      로그에 그 연결의 이름이 남음, 닫지 않은 연결의 점검 타이머가 프로세스를 붙잡지 않음
- [x] 변이가 모두 실패한다
- [x] typecheck·biome·lint:deps·bff 전체 테스트(실제 PostgreSQL·Redis, skip 0)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(53회차). 개발 설계 동의.
- 2026-12-16: 구현. 로컬 Redis 7(저장소 밖)에서 `bun test src/platform/redis src/platform/redis-sync-broker.test.ts` 47 pass / 0 fail.
  가짜 타이머 테스트는 점검 시각(3·6·9초)과 상한이 끝나는 시각(8초)이 겹치지 않는 주기를 쓴다(T183과 같은 이유).
  얼린 연결 실제 테스트에서 1초마다 보낸 GET: 상한 오류 9번 → close 순간 연결 닫힘 1번 → 성공(아키텍처 실측 4와 같다).
  바쁜 서버 테스트는 생성 5초 뒤 첫 점검 PING이 4~7초에 서버를 막는 Lua 스크립트 뒤에서 약 2초 기다리게 해, 점검 상한이 5초이고
  PING이 명령 상한(1초)을 타지 않는 것을 고정한다(앞뒤 1초 여유).
  변이 17개 모두 1개 이상 실패(스크립트는 저장소 밖): startHeartbeat 제거, PING 실패 때 close 생략, connect 생략, close·connect 순서 바꿈,
  PING 상한 제거, 단일 비행 제거, stop 검사 제거(실패 경로·성공 경로), 끊긴 연결에도 PING, 끊긴 연결 connect 실패에도 close,
  매 실패 warn, 매 성공 info, onClose 제거, onClose를 close 뒤에, 다시 붙는 connect를 기다리지 않음, 점검 상한 1초, PING을 명령 상한 클라이언트로.
  처음엔 "stop 검사 제거(성공 경로)"와 "다시 붙는 connect를 기다리지 않음"이 살아남아 테스트를 더했다: 멈춘 뒤 늦게 온 PING 답에 로그 없음,
  다시 붙는 동안(9·12초) 점검이 connect를 겹쳐 보내지 않음. 동치 변이 없음.
- 2026-12-16: main(T185 머지)을 머지 커밋으로 받고 index.md 행을 번호순으로 맞췄다. typecheck·biome·lint:deps 통과.
  `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7): 735 pass / 0 skip / 0 fail.
- 2026-12-16: PR CI(Redis 7.4.12)에서 바쁜 서버 테스트만 실패했다. 실패 기록에 경과 시간과 오류 문구를 남겨 다시 돌리자, 3초를 목표로 한
  Lua 스크립트(`redis.call('TIME')`으로 경과를 재는 반복)가 4초에 시작해 9초에 끝났고, 점검 PING은 9초에
  `BUSY Redis is busy running a script`를 받았다. 로컬 7.0.15에서는 3초에 끝난다. 스크립트 안의 `TIME`이 7.4에서는
  busy-reply-threshold(5초)까지 앞으로 가지 않는 것으로 보인다(관찰에서 낸 추정). 장치의 결함이 아니라 테스트가 서버 버전에 기댄 것이므로,
  바쁜 서버를 Lua 대신 프록시 `holdExisting()`으로 만든다: 4초에 요청을 붙잡고 7초에 보내, 5초 PING의 응답이 약 2초 늦는다.
  서버 버전과 CPU 속도에 기대지 않는다. 변이 "점검 상한 1초"·"PING을 명령 상한 클라이언트로"는 이 테스트로 여전히 실패한다.
- 2026-12-16: 리뷰(변이 25개 중 23개 실패)와 아키텍처 대조를 반영했다.
  - 문서 범위: PING 실패는 상한 안에 답하지 않는 것만이 아니라 오류 응답도 포함한다. 로컬 Redis의 `COMMAND INFO PING` 플래그는
    `fast`뿐이라 `loading`·`allow-busy`가 없다 — Lua가 `busy-reply-threshold`(기본 5초)를 넘기면 BUSY, 재시작 직후에는 LOADING을 받는다.
    반면 `KEYS` 같은 긴 명령은 PING이 차례를 기다리므로 PING을 보낸 뒤 5초 넘게 이어져야 실패한다. deployment.md·incident-response.md·
    위 표·heartbeat.ts 주석을 이 두 경우로 나눠 고쳤다.
  - 타이머 `unref`: 자식 프로세스에서 Redis에 닿는 연결을 열고 PING 한 번 뒤 닫지 않고 끝냈다. `unref`가 있으면 약 0.25초에 종료 코드 0,
    빼면 15초 안에 끝나지 않았다. 구분되므로 동치 변이가 아니고, "연결을 닫지 않아도 점검 타이머는 프로세스를 붙잡지 않는다" 테스트로 고정한다.
  - 연결 이름: 얼린 연결 테스트의 이름을 `refresh-tokens`로 하고 두 로그의 `connection` 값까지 비교한다.
  - 바쁜 서버 테스트: `holdExisting()`이 푼 바이트 수를 돌려주게 하고 0보다 큰지 단언한다 — 점검 PING이 붙잡히지 않았으면 테스트가 아무것도 확인하지 못한다.
  변이 "unref 제거"·"createRedisClient가 이름 대신 고정값"이 새 테스트로 실패한다.
  `bun test src/platform/redis src/platform/redis-sync-broker.test.ts`(로컬 Redis 7): 48 pass / 0 fail.
