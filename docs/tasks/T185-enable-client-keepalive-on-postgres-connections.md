# T185 — DB 서버가 사라지면 BFF 쪽 연결도 keepalive로 알아차린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

T178은 BFF(클라이언트)가 사라졌을 때 서버가 세션을 끝내도록 서버 소켓에 keepalive를 걸었다(`DEAD_CLIENT_DETECTION`, `apps/bff/src/platform/db/postgres.ts`).
반대 방향, PG 서버가 닫는 패킷 없이 사라지는 경우(장애 조치·노드 유실·네트워크 유실)의 BFF 쪽 소켓에는 상한이 없었다.
pg 클라이언트의 `keepAlive` 기본값은 false다(`pg/lib/client.js`: `keepAlive: c.keepAlive || false`).

- 요청 풀과 운영 명령은 T182 응답 상한(30초)이, 놀던 연결은 풀 idle 상한(30초)이 다룬다.
- 마이그레이션 연결은 응답 상한이 없다(`statement_timeout` 0, 긴 DDL). 서버가 쿼리를 확인한 뒤 사라지면 BFF는 보낼 것이 없어 TCP도 끊김을 모른다.
  실행기는 Job 기한(`deploy/k8s/base/bff-migrate-job.yaml` `activeDeadlineSeconds` 900초, 재시도 포함 전체)까지 응답을 기다린다.
  로컬 실측(아래 작업 로그): keepalive가 없으면 서버→BFF 패킷을 버린 뒤 75초 동안 아무 일도 일어나지 않았다.

근거:
- AWS Aurora PostgreSQL "Fast failover" 모범 사례: 클라이언트 TCP keepalive를 켜고 짧게 두면 DB가 응답하지 않을 때 열린 연결이 빨리 닫힌다.
  긴 쿼리용 연결은 소켓 타임아웃을 높게 두고 "rely on TCP keepalive parameters to stop long-running queries if the server goes down".
  tooday의 짝: 요청 풀 = T182 응답 상한, 마이그레이션 = 상한 없음 → keepalive.
- node-postgres Client 설정: `keepAlive`(소켓 keepalive 켜기), `keepAliveInitialDelayMillis`(첫 확인까지 지연). Pool 설정은 각 Client에 그대로 간다.
  pg 8.23.1 `lib/connection.js`는 소켓 'connect' 때 `stream.setKeepAlive(true, keepAliveInitialDelayMillis)`를 부른다.
  TLS 연결도 먼저 연 평문 net 소켓에 걸리므로 운영 TLS에서도 같다.
- Node `socket.setKeepAlive` 문서: 간격·횟수를 주지 않으면 `TCP_KEEPINTVL=1`, `TCP_KEEPCNT=10`. Bun 1.4.4도 같다(53회차 아키텍처 strace 실측).
  pg는 시작 지연만 넘기므로 감지 시간은 30 + 10×1 ≈ 40초다.
- AWS RDS "Dead connection handling": keepalive는 커널이 끊긴 연결을 알게 하는 장치다.

## 작업 내용

1. `postgres.ts`: 서버 쪽 `DEAD_CLIENT_DETECTION` 옆에 클라이언트 쪽 `DEAD_SERVER_DETECTION`
   (`keepAlive: true, keepAliveInitialDelayMillis: 30_000`, `satisfies Pick<pg.PoolConfig, …>`)을 두고 `buildPoolConfig` 반환값에 펼친다.
   요청 풀·마이그레이션·운영 명령이 모두 이 함수를 거치므로 연결 종류별 예외가 없다.
   30초는 서버 쪽 `tcp_keepalives_idle`(30)과 맞춘다. 간격·횟수는 pg가 넘기지 않으므로 Node 기본값을 그대로 쓴다(소켓을 직접 만지면 pg 내부에 기대게 된다).
2. `postgres.test.ts`: `buildPoolConfig` 설정 단언에 두 값을 더하고, 실제 PostgreSQL에서 `net.Socket.prototype.setKeepAlive`를 엿봐
   요청 풀·마이그레이션 연결 각각 첫 쿼리의 연결이 `[true, 30_000]`으로 한 번 부르는지 확인한다(설정이 pg를 거쳐 실제 소켓까지 가는지).
3. 문서: `docs/operations/database.md`에 "DB 서버가 사라졌을 때 BFF 쪽 연결 (T185)" 절, T180 절의 마지막 문장과 T182 표의 마이그레이션 칸을 고친다.

바뀌지 않는 것: 서버가 살아 있는 동안의 동작(긴 DDL 도중에도 끊기지 않는다, keepalive에는 서버 커널이 답한다), 서버가 끊는 메시지를 보낼 때(T180),
요청 풀의 응답 상한(T182)과 풀 idle 상한, 서버 쪽 keepalive(T178).

남는 경계: 보낸 쿼리를 서버가 확인하기 전에 사라지면 보낼 데이터가 남아 keepalive가 돌지 않고 재전송 한도까지 기다린다.
Linux 문서(`tcp_retries2`): 기본값 15의 한도는 924.6초이고 실제 한도의 하한이다. Job 기한(900초)이 먼저 오므로 이 경우는 T185 전과 같이 Job 기한에 끝난다.
pg·Bun이 `TCP_USER_TIMEOUT`을 노출하지 않아 상류를 기다린다.

기각한 안:
- 마이그레이션 연결에만 켜기: 요청 풀에도 해가 없고, 연결 종류별 분기가 생긴다. 운영 명령도 같은 함수를 거친다.
- `query_timeout`(pg 클라이언트 쪽 응답 상한)을 마이그레이션에 걸기: 긴 DDL과 끊김을 응답 시간으로 가릴 수 없다(T182 절과 같은 이유).

## 완료 기준

- [x] `buildPoolConfig`가 `keepAlive: true, keepAliveInitialDelayMillis: 30_000`을 싣는다
- [x] 실제 PostgreSQL: 요청 풀·마이그레이션 연결의 소켓에 `setKeepAlive(true, 30_000)`이 각각 한 번 불린다
- [x] 변이가 모두 실패한다
- [x] typecheck·biome·lint:deps·bff 전체 테스트(실제 PostgreSQL·Redis, skip 0)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(53회차). 개발 설계 동의.
- 2026-12-16: 구현. 로컬 PostgreSQL 16, `bun test src/platform/db/postgres.test.ts` 18 pass / 0 fail.
  변이(괄호는 실패 테스트): `keepAlive` 제거(설정 단언·소켓 확인), `keepAliveInitialDelayMillis` 제거(같음), 지연을 초 단위로 착각해 30(같음),
  요청 풀에만 적용(`createPostgresDatabase`에서 덧붙임, 같음), 마이그레이션 연결에서 `keepAlive: false`로 덮어씀(소켓 확인). 모두 실패.
  로컬 실측(root iptables, 저장소 밖 스크립트, 실제 `createPostgresMigrationDatabase` 설정): 마이그레이션 잠금을 잡고 `select pg_sleep(600)`을 보낸 뒤
  그 연결의 서버→BFF 패킷만 버렸다. 평문 연결 기준 40.8초에 `database_connection_error`(`code: ETIMEDOUT`) 1줄, 쿼리가 `ETIMEDOUT`으로 거절,
  잠금 해제 쿼리는 `Client has encountered a connection error and is not queryable`로 거절, 실행기가 1로 끝남(버린 뒤 39.3초).
  `keepAlive`를 뺀 같은 시나리오는 75초 동안 아무 일도 일어나지 않았다. 측정 뒤 iptables 규칙을 지우고 남은 서버 세션이 없음을 확인했다.
- 2026-12-16: 리뷰 반영(PR #196 리뷰). 운영 문서에 연결 방식별 로그 줄 수를 적었다. TLS 연결은 keepalive로 끊길 때 `ETIMEDOUT` 1줄에 더해
  `Connection terminated unexpectedly`(code 없음) 1줄이 찍힌다(리뷰 실측 TLS 2회 모두 2줄, 평문 1줄). 위 작업 로그의 1줄은 평문 실측이다.
  쿼리를 서버가 확인하기 전 서버가 사라진 경우를 "재전송 한도(약 15분)로 끊긴다"에서 "재전송 한도(924.6초 이상)가 Job 기한(900초)보다 길어
  T185 전과 같이 Job 기한에 끝난다"로 고쳤다(운영 문서 표·글머리표, 이 문서 남는 경계). 표의 30초가 기본값임을 적었다. 코드 변경 없음.
