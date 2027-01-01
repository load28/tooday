# T422 — 앱 세션이 내는 표를 한 번만 쓰게 저장한다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

앱은 자기 세션으로 표를 받아 WebView에 건네고, BFF는 그 표로 웹 세션을 만든다([native-bridge-design.md](../native-bridge-design.md)의 "표").
설계는 표 저장소(포트 하나, 어댑터 셋)를 요구한다. 표는 256비트, 60초, 한 번만 쓰고, 저장소에는 해시만 둔다. 그런데 `apps/bff/src/modules/auth/ports.ts`에는 표 포트가 없었다.

세션 저장소는 Redis가 있으면 Redis, 없으면 SQL이다(`refresh-token-store.ts`). 테스트는 메모리 어댑터도 쓴다.
운영 Redis는 7.1(`deploy/terraform/data-stores.tf`)이고 compose는 `redis:7-alpine`이라 `GETDEL`(6.2 이상)을 쓸 수 있다.

## 작업 내용

규칙은 [authentication-architecture.md](../authentication-architecture.md)의 "웹 세션을 만드는 표"에 있다.

- 포트 `WebTicketStore`: `issue(parentSessionId)`는 원문 표를, `redeem(ticket)`은 표를 낸 앱 세션의 id나 `null`을 돌려준다.
- `web-ticket.ts`: 수명(60초), 표 만들기(32바이트 난수 hex), 해시(SHA-256), 만료 판단을 세 어댑터가 함께 쓴다. 시각은 앱의 `Date.now()`다.
- 메모리: 해시를 키로 두고, 쓸 때 지운 뒤 만료를 본다.
- Redis(`adapters/redis-web-tickets.ts`): `SET web-ticket:<해시> … PX 60000`, 쓸 때 `GETDEL` 한 번.
- SQL(`adapters/sql/web-tickets.ts`): 쓸 때 `DELETE … RETURNING`. 낼 때 먼저 만료된 행을 `expires_at` 순으로 100개까지 지운다.
- 마이그레이션 `0026_web_tickets`: 표와 `expires_at` 인덱스를 트랜잭션 안에서 만들고, `tooday_app`에 SELECT, INSERT, DELETE를 준다. 새 표만 더해 배포 중에도 호환된다.
- `createWebTicketStore`를 `createRefreshTokenStore` 옆(`refresh-token-store.ts`)에 두었다. 앱 조립(`app.ts`)에는 잇지 않았다. 잇는 일은 b2가 한다.

설계와 다르게 한 곳:

- `createWebTicketStore`는 새 파일이 아니라 `refresh-token-store.ts`에 두고 의존 타입(`CreateRefreshTokenStoreDeps`)을 함께 쓴다.
- 테스트 격리를 위해 `platform/db/testing.ts`의 TRUNCATE 목록에 `web_tickets`를 더했다. 설계의 파일 목록에 없던 곳이다.
- 계약 테스트의 수명은 상수가 아니라 60,000과 59,999를 직접 적는다. 상수를 쓰면 수명을 바꾼 변이를 놓쳤다.
- 청소 테스트는 만료된 행 150개에서 한 번 내 50개가 남는 것에 더해, 남은 50개에서 한 번 더 내 살아 있는 표가 지워지지 않는 것을 본다. 만료된 행이 100개를 넘으면 만료 조건을 뺀 변이도 가장 이른 100개만 지워 놓쳤다.
- Redis 키의 TTL(60초 이하)을 보는 테스트를 더했다. 앱 시각 비교만으로는 `PX`를 뺀 변이를 놓친다.

기각한 대안:

| 대안 | 까닭 |
| --- | --- |
| 표에 `userId`와 `sessionCreatedAt`을 복사 | 같은 사실을 두 곳에 둔다. 웹 세션이 앱 세션에서 물려받는다 |
| 앱 세션마다 표 하나 | Redis에 인덱스 키와 Lua가 더 든다. 표의 수는 b2의 사용자별 한도가 막는다 |
| 만료 청소를 주기 작업으로 | 조립, 잠금, 작업을 새로 잇는다. 낼 때 정해진 수만큼 지우면 된다 |
| `for update skip locked` | 겹친 delete는 짧게 기다렸다가 지워진 행을 건너뛴다 |
| Redis `GET` 뒤 `DEL` | 원자적이지 않아 두 번 쓰인다(아래 변이 M4) |

## 한계

- 표를 내고 쓰는 주소가 없어 실제 요청으로는 아직 쓰이지 않는다. b2는 T416을 포함한 이미지가 모든 Pod에 한 번 나간 뒤 따로 배포한다.
- 모든 사용자 폐기(`revokeAll`)는 표를 지우지 않는다. 표를 쓸 때 앱 세션이 살아 있는지 보는 것(b2)에 기댄다.
- 만료는 앱의 시각으로 정하므로 Pod 사이 시계 차이만큼 수명이 달라질 수 있다. 세션 저장소와 같다.
- 로컬 Redis는 7.4.12다. 운영의 7.1에서는 돌려 보지 않았다(`GETDEL`은 6.2부터 있다).

## 완료 기준

- [x] 세 어댑터가 같은 계약 테스트를 통과한다.
- [x] 마이그레이션, 권한, 스키마 테스트가 통과한다.
- [x] 변이를 테스트가 잡는다(아래 작업 로그).
- [x] `lint`, `lint:deps`, `typecheck`, `check`
- [x] 인증 문서, 브리지 문서의 "BFF에서 바꿀 것", DB 운영 문서의 권한 표

## 대화 기록

> **사용자**(2027-01-01): 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라

## 작업 로그

- 2027-01-01: 로컬 PostgreSQL 16.16과 Redis 7.4.12(bun 1.3.13)에서 세 어댑터의 계약 테스트와 `migrations.test.ts`, `migrate.test.ts`를 돌려 통과했다.
  BFF 전체 테스트는 main과 같은 13개(로컬 bun 버전 차이, Redis 연결 끊김·종료 코드 관련)만 실패했다.
- 변이 28개를 하나씩 넣어 돌렸고 모두 테스트가 실패했다. 지우지 않고 읽기(어댑터마다), Redis `GET` 뒤 `DEL`, SQL select 뒤 delete, 만료 무시(공통과 어댑터마다),
  만료 경계 `<=`, 수명 60,001, Redis `PX` 뺌, 원문 저장(어댑터마다, Redis 값에 원문을 함께 둠), 청소의 만료 조건 뺌·경계 `<`·limit 뺌·limit 150, 16바이트 표, 고정 표,
  백엔드 선택을 SQL로 고정, 권한에서 DELETE 뺌·UPDATE 더함·권한 없음, `down`이 지우지 않음, 인덱스 뺌이다. 마이그레이션 변이는 변이마다 새 DB에서 돌렸다.
- 청소 문장의 계획: 10만 행(절반 만료), `analyze` 뒤, 캐시가 데워진 상태에서 `web_tickets_expires_at` 인덱스 스캔 100행과 기본 키 조회 100번, 0.4ms(버퍼 507)였다. 쓰는 문장은 기본 키 조회 한 번이다.
- 만료된 행 300개에서 10개를 동시에 내면 모두 성공하고 만료된 행은 남지 않았다(9.3ms, 한 번).
