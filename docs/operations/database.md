# DB 연결 예산 (T061)

BFF Pod마다 PostgreSQL 연결 풀을 하나씩 가지고, 준비 점검(`/ready`)이 쓰는 연결을 하나 더 쥔다(T335). Pod가 늘면 연결 수도 함께 는다.
배포 전에 아래 식이 RDS 한도 안에 드는지 확인한다.

```
HPA 최대 Pod 수 × (BFF_PG_POOL_SIZE + 준비 점검 1)  +  마이그레이션 Job 1  +  운영 여유(관리 도구·모니터링 10)
  ≤  RDS max_connections × 0.8
```

예: Pod 최대 10, 풀 10 → 110 + 1 + 10 = 121. `db.t4g.medium`(max_connections 약 400) 안에 든다.

## 연결 한도 (T265)

앱의 로그인 계정 `tooday_app_1`과 `tooday_app_2`는 연결을 각각 150개까지만 연다(`APP_LOGIN_CONNECTION_LIMIT`, `apps/bff/src/platform/db/app-login-accounts.ts`). 샌 계정 하나가 연결을 모두 쥐어, 그 계정을 막을 소유자까지 붙지 못하는 일을 막는다. 마이그레이션 Job이 돌 때마다 두 계정에 맞춘다.

| 봐야 할 것 | 식 | 지금 | CI가 보는 곳 |
| --- | --- | --- | --- |
| 앱이 한도에 걸리지 않는다 | (HPA 최대 Pod 수 + `maxSurge`) × (`BFF_PG_POOL_SIZE` + 준비 점검 1) ≤ 한도 | (10 + 1) × 11 = 121 ≤ 150 | `scripts/ci/check-app-connection-limit.ts`(렌더한 production overlay) |
| 두 계정이 가득 차도 소유자의 자리가 남는다 | 2 × 한도 + Job 1 + 운영 여유 10 ≤ max_connections × 0.8 | 311 ≤ 320 | `scripts/ci/check-database-connection-capacity.ts`(`db_instance_class`의 기본값) |

- **max_connections 약 400은 계산한 값이다.** RDS의 기본값은 [`DBInstanceClassMemory / 9531392`](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html)이고, 이 메모리는 표시된 크기보다 작다. 같은 식을 쓰는 Aurora PostgreSQL의 [표](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.setting-capacity.html)는 2GiB에 189, 8GiB에 823이다. 4GiB는 그 사이를 메모리로 나눠 약 400으로 본다.
- **진짜 값은 Job의 로그 `app_login_ready`에 있다.** `connectionLimit × 2 + 11`이 `maxConnections × 0.8`보다 크면 한도를 낮추거나 인스턴스를 키운다. 인스턴스를 바꾼 뒤에도 이 줄을 본다. CI의 표에 없는 인스턴스는 이 값을 표에 적는다.
- **CI가 보지 않는 것이 둘이다.** tfvars나 `-var`로 바꾼 인스턴스와, 컨테이너의 `env`로 덮은 풀 크기다. 풀 크기는 ConfigMap(`bff-config`)에서만 바꾼다.
- **한도를 낮춰도 이미 열린 연결은 끊기지 않는다.** 새 연결만 거절된다.
- 배포하거나 노드를 비울 때 끝나 가는 옛 Pod의 연결도 센다. 옛 Pod와 새 Pod를 합쳐 열셋까지는 풀이 모두 차도 된다. 넘으면 새 연결만 거절되고 옛 Pod가 끝나면 풀린다.
- 한도는 로그인을 마친 연결만 센다. 비밀번호 없이 연결만 열어 두는 것은 막지 못한다([런북](../security/incident-response.md#12-그-밖의-시크릿)의 "DB에 붙지 못할 때").
- 로컬 클러스터와 테스트의 PostgreSQL은 `max_connections`가 100이라 한도가 뜻이 없다.

## 준비 점검의 연결 (T335)

`/ready`는 요청 풀이 아니라 자기 연결 하나로 `select 1`을 보낸다. 요청과 같은 줄에 서면, 느린 문장이나 잠금으로 풀이 찬 동안 DB가 멀쩡해도
점검이 2초를 넘겨 실패하고, 같은 일을 겪는 Pod가 모두 함께 트래픽에서 빠질 수 있다.

- 연결, 문장, 응답의 상한이 모두 점검의 상한(2초)이다. 답하지 않는 연결은 그때 버리고 다음 점검이 새로 붙는다. 버릴 때 `database_query_timeout`(`timeoutMs` 2000)이 1줄 찍힌다.
- 점검이 겹치면 도는 점검 하나의 결과를 함께 받는다(T408). 새로 묻지 않으므로 이 연결에 줄이 서지 않는다. 도는 점검이 답을 못 받는 동안 온 점검은 그 점검이 끝날 때까지, 길어야 2초를 기다린다. 끝난 뒤에 온 점검은 새로 묻는다.
- **`/ready`가 200이어도 요청은 실패할 수 있다.** 풀이 찼거나 풀의 연결만 막힌 것은 `trpc_internal_error`와 5xx로 본다. 막힌 연결은 그 연결로 질의를 보낸 뒤 아래 응답 상한(T182)을 넘기면 버려진다.
- **거꾸로 요청은 멀쩡한데 `/ready`만 503일 수 있다.** 계정의 연결 한도가 찬 동안 점검이 새로 붙어야 하는 Pod다. 막 뜬 Pod의 첫 점검과, 점검의 연결이 수명(30분)을 다한 뒤의 점검이 그렇다. 자리가 나면 다음 점검이 200이다. 가르는 법은 [런북](../security/incident-response.md#12-그-밖의-시크릿)의 "DB에 붙지 못할 때"에 있다.
- **점검이 실패한 까닭은 로그에 남는다(T343).** 실패하기 시작하면 `readiness_check_failed`(warn, `check`·`code`·`message`), 다시 되면 `readiness_check_recovered`(info, `check`·`failedForMs`)가 찍힌다. JSON 레코드에서는 `message` 필드가 `field_message`다.
  - 실패가 이어지는 동안에는 까닭마다 1줄이고 되풀이하지 않는다. **`readiness_check_recovered`가 없으면 아직 실패하는 중이다.** 다만 마지막 줄이 지금의 까닭이 아닐 수 있다. Pod가 그대로 종료돼도 이 줄은 없다.
  - 까닭은 `code`(서버 오류면 SQLSTATE, 소켓 오류면 Node 오류 코드)로 가르고, 없으면 `message`로 가른다. 코드가 같으면 그사이 문구가 바뀌어도 첫 문구만 남는다. 계정의 한도와 서버의 자리가 찬 것은 둘 다 `53300`이다.
  - 한 번 실패해도 찍힌다. Pod가 트래픽에서 빠지는 것은 이어 두 번 실패할 때다(`deploy/k8s/base/bff.yaml`).
  - `failedForMs`는 처음 실패한 점검이 끝난 때부터 처음 다시 된 점검이 끝난 때까지다. DB가 실제로 끊긴 시간과는 점검의 간격과 상한만큼 다를 수 있다.
  - 종료를 시작한 뒤의 503은 남기지 않는다.
- `BFF_PG_IDLE_TIMEOUT_MS`와 `BFF_PG_MAX_LIFETIME_SECONDS`는 이 연결에 듣지 않는다. 늘 기본값(30초, 1800초)이다.

## 풀 설정

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `BFF_PG_POOL_SIZE` | 10 | Pod 하나의 요청 풀이 여는 최대 연결 수. 준비 점검의 연결 하나는 따로다 (T335) |
| `BFF_PG_IDLE_TIMEOUT_MS` | 30000 | 쓰지 않는 연결을 닫는 시간 |
| `BFF_PG_MAX_LIFETIME_SECONDS` | 1800 | 연결 최대 수명. 장애 조치 뒤 새 노드로 연결이 다시 퍼진다 |
| `BFF_PG_STATEMENT_TIMEOUT_MS` | 10000 | 문장 하나의 최대 실행 시간. 한 사용자의 쓰기와 조회가 Pod 안에서 차례를 기다리는 상한이기도 하다 (T284·T289) |
| `BFF_PG_CONNECT_TIMEOUT_MS` | 5000 | 풀에서 연결을 얻기까지 기다리는 상한 |
| `BFF_PG_QUERY_RESPONSE_TIMEOUT_MS` | 30000 | 빌려 간 연결에서 쿼리 응답을 기다리는 상한. `BFF_PG_STATEMENT_TIMEOUT_MS`보다 커야 한다 (T182) |
| `BFF_READS_PER_USER` | 2 | 한 사용자가 Pod 하나에서 함께 돌리는 조회 수 (T289) |

시간 값은 밀리초로 2,147,483,647(약 24.8일)까지, `BFF_PG_MAX_LIFETIME_SECONDS`는 2,147,483초까지 받는다. `BFF_PG_STATEMENT_TIMEOUT_MS`는 응답 상한보다
작아야 하므로 하나 적은 값까지다. 넘으면 BFF와 `revoke-sessions`가 뜨지 않고 `process_fatal_error`에 설정 이름, 상한, 까닭을 남긴다(T323).
타이머는 이보다 긴 시간을 받으면 기다리지 않고 바로 울려서, 연결이나 응답을 기다리지 못하거나 질의마다 연결을 새로 만든다.
PostgreSQL도 이보다 긴 `statement_timeout`과 `idle_in_transaction_session_timeout`을 거절한다.

## 한 사용자의 쓰기 (T284)

업무와 프로젝트의 쓰기는 사용자마다 한 번에 하나씩 한다. 줄은 두 곳에 있다.

| 줄 | 자리 | 기다리는 동안 쥐는 연결 | 기다리는 상한 |
| --- | --- | --- | --- |
| 같은 Pod | 프로세스 안(`apps/bff/src/platform/user-turns.ts`) | 없음 | `BFF_PG_STATEMENT_TIMEOUT_MS` |
| Pod 사이 | DB 잠금(`pg_advisory_xact_lock`) | Pod마다 하나 | `BFF_PG_STATEMENT_TIMEOUT_MS` |

- 한 사용자가 쓰기를 아무리 몰아 보내도 Pod 하나에서 쓰기로 쥐는 연결은 하나다. 나머지 연결은 다른 사용자가 쓴다.
- Pod 안의 줄에서 상한을 넘기면 쓰기를 시작하지 않고 503(`SERVER_BUSY`, `Retry-After: 1`)으로 답한다.
- 이 503은 오류 로그를 남기지 않는다. 요청 로그의 상태와 경로로 찾는다.
- Pod 안의 줄은 요청이 줄에 선 때부터 센다. 줄이 길면 앞의 쓰기가 모두 정상이어도 상한을 넘긴 뒤의 쓰기는 503이다.
- 차례가 온 뒤에 연결을 빌린다. 그때 다른 요청이 풀을 채우고 있으면 `BFF_PG_CONNECT_TIMEOUT_MS`까지 기다리고, 넘기면 500이다.
- 종료 상한을 넘기면 연결을 얻은 쓰기 하나만 마무리되고, 줄에 남은 쓰기는 시작하지 않는다. 그때 `trpc_internal_error`(`driver has already been destroyed`)가 남은 수만큼 찍힌다.
- 조회는 이 줄을 서지 않는다. 조회의 차례는 따로 있다(아래).
- **`users`에 딸린 행을 둘 이상 잠그는 앱의 트랜잭션은 `users` 행부터 잠근다**(T341). 계정 삭제가 `users` 행부터 지우고 외래 키를 따라 나머지를 지우기 때문이다. 반대 순서로 잠그면
  서로 기다려 PostgreSQL이 둘 가운데 하나를 `deadlock detected`로 끊는다. 쓰기는 Pod 사이의 줄에 서는 문장에서 `users` 행도 `for key share`로 잠근다. 지운 표시의 정리, DB에 두는 세션의 갱신과 폐기도 `users` 행부터 잠근다.
  새 트랜잭션을 더할 때도 지킨다. 행을 쥔 채 다른 트랜잭션을 기다리지 않는 것(만료된 토큰의 청소처럼 `skip locked`로 고른 행만 지우는 것)은 지키지 않아도 된다.
- 같은 사용자의 계정 삭제를 기다린 쓰기는 401(`UNAUTHENTICATED`)로 끝난다.
- 프로젝트를 정하는 업무 생성과 수정은 이 줄에 서기 전에 그 프로젝트가 있는지 조회한다. 이 조회는 어느 줄도 서지 않아, 몰리면 풀을 채울 수 있다.

쓰기 하나가 기다릴 수 있는 시간은 세 상한의 합이다. 이 뒤에 쓰기 자신의 문장이 돈다.

| 차례로 기다리는 것 | 상한 | 기본값 |
| --- | --- | --- |
| Pod 안의 줄 | `BFF_PG_STATEMENT_TIMEOUT_MS` | 10초 |
| 풀의 연결 | `BFF_PG_CONNECT_TIMEOUT_MS` | 5초 |
| 다른 Pod가 쥔 DB 잠금 | `BFF_PG_STATEMENT_TIMEOUT_MS` | 10초 |

- **기본값에서도 합이 25초다.** 셋이 겹치면 종료 때 요청을 기다리는 상한(20초, `BFF_SHUTDOWN_TIMEOUT_MS`)을 넘는다. 쓰기 자신의 문장까지 느리면 웹의 요청 상한(30초, `BFF_REQUEST_TIMEOUT_MS`)도 넘는다. 웹은 실패로 보지만 행은 남는다.
- `BFF_PG_STATEMENT_TIMEOUT_MS`를 올리면 합은 그 두 배만큼 오른다.

## 한 사용자의 조회 (T289)

로그인한 사용자의 조회(tRPC query)는 사용자마다 Pod 하나에서 `BFF_READS_PER_USER`개씩 돈다. 종류가 달라도 한 줄이다(`apps/bff/src/trpc/init.ts`의 `protectedProcedure`).

- **한 사용자의 조회와 쓰기가 줄을 지나 함께 쥐는 연결은 많아야 일곱이다.** 연결을 가장 많이 쓰는 인사이트가 한 번에 셋을 쓰므로 2 × 3에 쓰기 하나를 더한다. 풀 10에서 셋이 다른 사용자에게 남는다. 차례보다 먼저 하는 세션 유효성 확인은 이 일곱에 들지 않는다(아래). 이 값이나 풀 크기를 바꾸거나, 연결을 셋보다 많이 함께 쓰는 조회를 더하면 다시 센다.
- 차례를 `BFF_PG_STATEMENT_TIMEOUT_MS`까지 얻지 못하면 읽지 않고 503(`SERVER_BUSY`, `Retry-After: 1`)으로 답한다. 이 503은 오류 로그를 남기지 않는다. 요청 로그의 상태와 경로로 찾는다.
- **하나에 t초 걸리는 조회를 한꺼번에 보내면 t초마다 둘씩 끝난다.** N번째는 `⌊(N−1)/2⌋ × t`초를 기다리고, 이것이 상한을 넘으면 503이다. 3초짜리면 아홉째부터다.
- 배치 요청은 안에 든 조회마다 따로 차례를 선다.
- 세션 확인(`auth.getCurrentUser`)과 `pub.*`, SSE, `/health`, `/ready`는 차례를 서지 않는다. 조회가 하는 세션 유효성 확인도 차례보다 먼저 한다.
  - Redis가 있으면 이 확인은 풀을 채우지 않는다. 조회 590개가 몰려도 열린 연결은 4~8개였다(캐시가 비었을 때도 같다).
  - Redis가 없으면(`BFF_SINGLE_INSTANCE=true`나 개발 환경) 사용자를 확인하는 요청마다 `refresh_tokens`를 읽는다(`isSessionLive`). 몰리면 풀 열이 다 차지만 짧은 조회라 곧 빈다.
- **줄에서 기다리다 클라이언트가 끊은 조회는 바로 줄에서 빠진다**(T302). 웹에서는 새로 고치거나, 인사이트 화면을 떠나거나 그 기간을 바꾸거나, 세션이 끝날 때 끊는다. 업무 읽기는 화면을 떠나도 끊지 않는다. 빠진 조회는 읽지 않고 499로 끝나며 오류 로그를 남기지 않는다.
  - 이미 차례를 받은 조회는 끊겨도 끝까지 돌고, 같은 사용자의 다음 조회는 그 뒤에 선다. 웹의 30초 상한을 넘겨 끊은 것은 기본값에서 이쪽이다. 줄에서는 10초까지만 기다리기 때문이다.
  - 쓰기는 끊겨도 줄에서 빠지지 않고 저장된다.
  - 웹의 탭 하나는 보고 있는 집계마다 한 번에 하나만 읽고, 읽는 중에 바뀌면 끝난 뒤에 다시 읽는다(T298). 그래서 잇따라 저장해도 끊긴 집계가 차례를 차지하지 않는다.
- 줄은 Pod마다 있다. Pod가 열이면 한 사용자가 모두 스물까지 함께 돌린다.

조회 하나는 차례(10초), 풀의 연결(5초), 자기 문장(10초)을 합쳐 기본값에서 25초까지 걸린다. 웹의 요청 상한(30초) 안이지만 종료 때 요청을 기다리는 상한(20초)은 넘을 수 있다. 문장이 여럿인 조회는 문장마다 상한이 있어 더 길 수 있다.

## 앱의 권한 (T248·T249·T253·T257)

마이그레이션 `0012_app_role`이 앱에 필요한 권한만 가진 역할 `tooday_app`을 만든다. 이 역할로는 로그인할 수 없다. 앱은 이 역할에만 속한 로그인 계정으로 붙는다.

| 계정 | 만드는 곳 | 쓰는 곳 |
| --- | --- | --- |
| 표의 소유자. 운영은 RDS 마스터 `tooday` | Terraform(운영), docker compose(개발) | 마이그레이션 Job, 소유자 운영 명령(아래), 개발 서버(`bun run dev`), 테스트의 준비 |
| `tooday_app_1`, `tooday_app_2` | 마이그레이션 Job | 운영과 로컬 클러스터의 앱, 앱 Pod에서 도는 운영 명령(`revoke-sessions`). 회전할 때 둘을 번갈아 쓴다 |
| `tooday_app_test` | BFF 테스트 | BFF 테스트 |

앱의 계정은 `ensureAppLogin`(`apps/bff/src/platform/db/app-login.ts`)이 만든다. 테스트도 같은 함수를 쓴다.

- 계정이 없으면 만들고, 있으면 비밀번호를 주어진 값으로 맞춘다. 그래서 Job은 몇 번 돌아도 된다.
- 이미 있는 계정이 `tooday_app`에만 속하고 다른 권한, 속성, 소유와 그 역할을 남에게 줄 권한(admin option)이 없을 때만 받아들인다. 아니면 비밀번호도 권한도 바꾸지 않고 실패한다. 앱의 비밀에 소유자 계정을 적어 두면 여기서 배포가 멈춘다.
- 연결 한도도 함께 건다(위 "연결 한도"). 계정은 자기 한도를 바꾸지 못한다.
- 비밀번호는 원문이 아니라 SCRAM-SHA-256 검증값으로 보낸다. 원문을 보내면 DB 로그에 남을 수 있다([CREATE ROLE](https://www.postgresql.org/docs/16/sql-createrole.html)).

역할 `tooday_app`의 권한:

| 표 | 권한 |
| --- | --- |
| `users`, `projects`, `tasks` | SELECT, INSERT, UPDATE, DELETE |
| `refresh_tokens` | SELECT, INSERT, UPDATE, DELETE, TRUNCATE |
| `sync_counters` | SELECT, INSERT, UPDATE |
| `audit_events` | INSERT |
| `web_tickets` | SELECT, INSERT, DELETE |
| `kysely_migration` | SELECT |
| `kysely_migration_lock` | 없음 |

함수는 `prune_audit_events(integer)` 하나를 실행할 수 있다.

- 스키마 `public`에는 USAGE만 있다. 표를 만들거나 바꾸거나 지울 수 없다. 감사 기록은 넣을 수 있고, 읽거나 고칠 수 없고, 아래 함수로 보존 기간이 지난 행만 지울 수 있다.
- `projects`의 UPDATE는 정리 작업의 `for update`가, `refresh_tokens`의 TRUNCATE는 PostgreSQL 세션 저장소에서 모든 사용자를 끊는 폐기(`revoke-sessions --all-users`)가, `kysely_migration`의 SELECT는 기동 때 빠진 마이그레이션을 찾는 검사가 쓴다. `web_tickets`에는 UPDATE를 주지 않는다. 표를 쓰면 지우고, 낼 때 만료된 행을 지운다. 청소가 겹치지 않게 하는 것은 행 잠금(`for update`, UPDATE 권한이 든다)이 아니라 advisory 잠금이다(T422).
- 역할은 DB가 아니라 서버(클러스터)에 하나다. `pg_dump`로 DB 하나만 다른 서버에 옮길 때는 받는 서버에 이 역할을 먼저 만들어야 GRANT가 들어간다.

### 소유자 운영 명령 (T257)

운영에서 소유자 계정이 필요한 일은 셋이고, 정해 둔 명령으로만 한다(`apps/bff/src/owner-command.ts`). SQL을 받지 않고, 셋이 아니면 DB에 붙지 않는다.

| 명령 | 하는 일 |
| --- | --- |
| `audit-events <USER_ID>` | 한 사용자의 감사 기록을 읽는다 |
| `block-app-login <계정>` | 로그인을 막고 열린 세션을 끝낸다. 다음 배포의 Job이 그 계정을 쓰면 다시 연다 |
| `drop-app-login <계정>` | 막고, 세션을 끝내고, 그 계정의 것과 계정을 지운다. 앱의 비밀이 가리키는 계정이면 거절한다 |

- `<계정>`은 `tooday_app_1`과 `tooday_app_2`뿐이다. 역할 `tooday_app`이나 소유자를 넣으면 거절한다.
- `bun scripts/owner-command.ts`가 지금 배포된 이미지로 한 번짜리 Job을 만든다. Job은 마이그레이션 Job과 같은 두 비밀만 받는다. 쓰는 때와 절차는 [침해 대응 런북](../security/incident-response.md#12-그-밖의-시크릿)에 있다.
- 순서는 자신을 그 계정의 멤버로 넣기, 세션을 끊으며 로그인 막기, 세션이 끝나기를 기다리기, 남은 세션 확인, 지우기다. 멤버가 되어야 슈퍼유저나 `pg_signal_backend`가 아닌 소유자도 세션을 끝낼 수 있다.
- 세션을 끊는 신호와 로그인 막기는 한 `do` 블록이다. 계정은 자기 비밀번호를 바꿀 수 있어서, 샌 계정의 연결이 그 변경을 커밋하지 않고 쥐고 있으면 로그인 막기가 그 뒤에서 기다리기만 한다. 신호를 보내자마자 막으면 끊긴 연결이 다시 붙어 또 쥐기 전에 막는다.
- 이 블록은 최대 10번 다시 시도한다. 막히기 전까지는 샌 계정도 새로 붙어 같은 행을 고칠 수 있으므로, 한 번은 질 수 있다(잠금 시간 초과나 `tuple concurrently updated`).
- 세션이 남은 채 계정을 지우면 그 연결이 계속 열려 있으므로, 남아 있으면 지우지 않고 실패한다.
- 로컬 클러스터에서도 같은 명령이 된다. BFF 테스트는 테스트 서버에서 두 계정을 만들었다 지운다.

### 감사 기록을 지우는 함수 (T248)

마이그레이션 `0014_prune_audit_events`가 함수 `prune_audit_events(batch_size)`를 만든다. 보존 기간(1년)이 지난 `audit_events` 행을 오래된 것부터 `batch_size`개까지 지우고 지운 수를 돌려준다.

- 보존 기간은 함수 안에만 있고 인자로 받지 않는다. 앱은 기간을 줄일 수 없고, 바꾸려면 마이그레이션을 더한다.
- 함수는 소유자의 권한으로 돈다(`security definer`). 소유자는 `audit_events`의 SELECT와 DELETE만 가진 역할 `tooday_audit_retention`이다. 이 역할로는 로그인할 수 없고, 이 역할의 권한을 쓸 수 있는 멤버도 없다. 실행할 수 있는 것은 이 역할과 `tooday_app`뿐이다.
- 부르는 곳은 BFF의 주기 작업이다(`apps/bff/src/platform/db/audit-retention.ts`). Pod마다 켜질 때와 하루에 한 번 시도하고, 때가 겹치면 한 곳만 돈다. 한 번 돌 때 5,000행씩 최대 100번 부르고, 남은 행은 다음 번에 지운다. 사흘 동안 한 번도 끝내지 못하면 메일로 알린다([런북의 "감사 기록 정리 경보"](../security/incident-response.md#감사-기록-정리-경보-t259)).
- 다른 계정이 만든 이 역할이 이미 있는 서버에서는 마이그레이션을 돌리는 계정에 이 역할의 ADMIN이 있어야 한다. 없으면 `0014`가 `permission denied to grant role`로 멈춘다.

DB 하나만 다른 서버로 옮길 때(`pg_dump`)는 함수의 소유자가 따라오지 않는다. 역할만 먼저 만들고 복원하면 `must be able to SET ROLE "tooday_audit_retention"` 오류가 나고, 함수는 표의 소유자 것으로 남아 소유자의 권한으로 돈다. 이력에는 `0014`가 적용된 것으로 옮겨지므로 다음 배포도 고치지 않는다. 표를 소유할 계정으로 아래 순서를 따른다(로컬 PostgreSQL 16에서 확인했다).

1. 받는 서버에 역할 `tooday_app`과 `tooday_audit_retention`을 만든다.
2. 복원한다. 위 오류 하나가 난다. 이 오류를 피하려고 복원 전에 `0014`가 잠시 주는 권한을 미리 주지 않는다. 함수의 소유자가 먼저 바뀌어 PUBLIC의 실행 권한을 거두지 못한다.
3. `0014_prune_audit_events`의 마지막 다섯 문장을 한 트랜잭션으로 돌린다.
4. 함수의 소유자가 `tooday_audit_retention`이고, 실행 권한이 이 역할과 `tooday_app`에만 있는지 본다.

```sql
select proowner::regrole, proacl from pg_proc where proname = 'prune_audit_events';
```

## 업무가 가리키는 프로젝트 (T337)

업무는 자기 사람의 프로젝트만 가리킨다. 앱은 쓰기 전에 확인하고(`task.create`, `task.update`), DB는 외래 키 `tasks_user_id_project_id_fkey`로
남의 프로젝트나 없는 프로젝트를 가리키는 쓰기를 거절한다. 거절은 앱의 확인이 빠졌거나 확인한 뒤 프로젝트 행이 지워졌다는 뜻이고
답은 500이다. 로그 `trpc_internal_error`의 `message`에 거절한 제약의 이름이 남는다.

- 프로젝트 행을 지우면 그것을 가리키던 업무는 `project_id`만 빈다. `user_id`는 그대로다.
- 이 외래 키 하나가 전의 `tasks_project_id_fkey`를 대신한다(T338). 프로젝트 행을 지울 때 업무를 `(user_id, project_id)`로 찾아 `tasks_user_id_project_id_status_deleted_at` 인덱스를 앞에서부터 쓴다.
  전의 것은 `project_id`만으로 찾아서, 계정을 지우면 프로젝트마다 그 인덱스를 처음부터 끝까지 훑었다.

### 마이그레이션이 `0018`~`0020`에서 멈췄을 때 (T338)

Job이 실패하면 새 앱은 배포되지 않고 옛 앱이 그대로 돈다. 멈춘 마이그레이션만 되돌아가고 앞의 것은 적용된 채로 남는다. 고친 뒤 Argo CD에서 다시 동기화하면 남은 것부터 이어서 한다.
로그 `migrations_failed`의 `message`에는 마이그레이션의 이름이 없다. 마지막으로 적용된 것은 아래 SQL로 본다. 이 절의 SQL은 모두 다음 절의 `kubectl exec` 명령에 넣어 앱의 계정으로 돌린다.

```sql
select name from kysely_migration order by name desc limit 1;
```

**`message`에 `tasks_user_id_project_id_fkey`가 있을 때.** 이미 있던 업무까지 확인하는 `0019`가 어긋난 업무를 찾은 것이다. 새로 어긋나는 쓰기는 `0018`이 이미 거절한다. 다음 절의 순서로 찾아 고친다. 고치기 전에는 다음 배포도 같은 곳에서 멈춘다.

**`message`가 `canceling statement due to lock timeout`일 때.** 표의 잠금을 기다리다 물러난 것이고, 셋 가운데 어느 것에서나 날 수 있다. 본문은 `tasks`와 `projects`만 잠그지만, 그에 앞서 실행기가 자동 정리를 비키게 하려고 모든 표를 앱을 막지 않는 잠금으로 잡는다. 앞의 잠금은 표마다 3초까지, 본문의 잠금은 앱과 서로 기다리지 않으려고 0.4초까지 기다린다(T342).
물러날 때마다 `migration_yielded`(warn)에 마이그레이션의 이름과 다시 할 때까지의 시간이 남는다. 실행기가 쉬는 시간만 약 3분에 걸쳐 열 번 다시 하고, 그래도 얻지 못하면 `migrations_failed`를 남긴다. Job은 세 번까지 다시 하되 모두 합쳐 15분을 넘기지 않는다.
15분에 닿아 끊긴 Pod는 `migrations_failed` 없이 끝나므로 `migration_yielded`를 본다. Pod가 사라져 `kubectl logs`로 볼 수 없으면 CloudWatch에서 본다([컨테이너 로그](deployment.md#컨테이너-로그-t239)). 모두 물러났으면 표를 쥔 것을 찾는다.

```sql
select l.relation::regclass as table_name, l.mode, l.granted, l.pid, a.usename
from pg_locks l
join pg_stat_activity a using (pid)
join pg_class c on c.oid = l.relation
where a.datname = current_database() and c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
order by l.granted desc, l.pid;
```

- 몇 번 돌려도 같은 `pid`와 `mode`가 남아 있으면 그것이 끝난 뒤 다시 동기화한다. 앱의 짧은 요청도 함께 나오고, 앱의 연결 하나는 여러 요청에 같은 `pid`를 쓴다.
- `usename`이 비어 있으면 자동 정리(autovacuum)다. 보통은 마이그레이션이 비키게 하지만, 트랜잭션 번호 되감김(랩어라운드)을 막는 자동 정리는 비키지 않는다. `pg_stat_activity`의 `query`는 앱의 계정에 가려져 보이지 않는다.

### 어긋난 업무를 찾고 고치기 (T337)

지금까지의 앱은 어긋난 업무를 쓰지 않았다(main의 이력에서 `task.create`와 `task.update`가 늘 먼저 확인하는 것을 보았다). DB를 직접 고친 적이 있으면 아래로 찾는다. 앱의 계정으로 읽는다.

```bash
kubectl exec -i -n tooday deploy/bff -- bun -e '
  const { Client } = require("pg");
  const client = new Client(process.env.DATABASE_URL);
  await client.connect();
  const results = await client.query(require("node:fs").readFileSync(0, "utf8"));
  for (const { command, rows } of [results].flat()) console.log(command, rows);
  await client.end();' <<'SQL'
select t.id as task_id, t.user_id, t.project_id
from tasks t join projects p on p.id = t.project_id
where p.user_id <> t.user_id;
SQL
```

`SELECT []`이면 없는 것이다. 나온 업무는 사람이 보고 정한다. 저절로 고치지 않는다. 프로젝트에서 떼려면 업무마다 같은 명령에 아래 SQL을 넣는다.
앱의 쓰기와 같은 잠금을 잡고 동기화 번호를 올려서, 열려 있는 화면도 다음 동기화에서 바뀐 값을 받는다. 자기 프로젝트로 옮기려면
`null` 자리에 `'<PROJECT_ID>'`처럼 그 프로젝트의 id를 따옴표로 감싸 적는다. `UPDATE []`가 나오면 업무나 사용자의 id가
틀려 업무를 고치지 않은 것이다. 지금 값과 다른 남의 프로젝트를 적으면 외래 키가 거절하고 아무것도 바뀌지 않는다.

```sql
begin;
select pg_advisory_xact_lock(hashtext('<USER_ID>')) from users where id = '<USER_ID>' for key share;
with next as (
  insert into sync_counters (user_id, seq) values ('<USER_ID>', 1)
  on conflict (user_id) do update set seq = sync_counters.seq + 1
  returning seq
)
update tasks set project_id = null, sync_seq = next.seq, version = version + 1, updated_at = now()
from next where id = '<TASK_ID>' and user_id = '<USER_ID>'
returning id, project_id;
commit;
```

## RDS Proxy

Pod 수가 많아져 식을 넘기면 RDS Proxy를 앞에 둔다.

- 사용자별 쓰기 잠금은 트랜잭션 단위(`pg_advisory_xact_lock`)라 연결 고정(pinning)을 일으키지 않는다.
- 주기 작업 잠금(T059)은 세션 잠금이라 작업 동안 연결 하나가 고정된다. 하루·6시간·1시간에 한 번이라 영향이 작다.
- 세션 파라미터(`statement_timeout` 등)를 연결 시작 옵션으로 보내므로, Proxy에서는 연결 고정이 생긴다.
  Proxy를 쓸 때는 RDS 파라미터 그룹에 같은 값을 두고 BFF 쪽 옵션을 끄는 것을 검토한다.

## 서버가 연결을 끊을 때 (T180)

장애 조치·재부팅·버전 업그레이드·`pg_terminate_backend`로 서버가 연결을 끊으면 BFF 프로세스는 그대로 살아 있다.
요청 풀, 준비 점검의 연결(T335), 마이그레이션 연결, 운영 명령(`revoke-sessions`)이 모두 같은 풀 생성 함수(`apps/bff/src/platform/db/postgres.ts`)를 거친다.

| 끊길 때 연결 상태 | 결과 |
| --- | --- |
| 놀던 연결(풀 안) | 풀이 버리고, 다음 요청은 새 연결을 연다 |
| 요청이 빌려 간 연결, 쿼리 사이 | 그 연결의 다음 쿼리만 거절되고, 연결은 반납 때 버려진다 |
| 요청이 빌려 간 연결, 쿼리가 도는 중 | 그 쿼리가 `57P01`로 거절되고, 연결은 반납 때 버려진다(T182) |

- 끊길 때마다 `database_connection_error`(warn, `code`·`message`)가 찍힌다. `code`는 서버 오류면 SQLSTATE(`57P01` 등), 소켓 오류면 Node 오류 코드이고, 없으면 빠진다.
  놀던 연결은 1줄, 쿼리 사이에 빌려 가 있던 연결은 2줄까지 나온다. 쿼리가 돌던 연결은 소켓 닫힘을 반납 전에 봤으면 1줄이고,
  반납이 먼저면 연결을 그때 버리므로 0줄이다(그 쿼리의 `57P01` 오류는 요청 쪽으로 간다). 장애 조치 한 번에 Pod마다 열려 있던 연결 수(최대 `BFF_PG_POOL_SIZE` + 준비 점검 1)만큼 찍힐 수 있다.
- T180 전에는 이 오류를 듣는 쪽이 없어 프로세스가 끝났다(exit 1). 오류 출력에 연결 설정(비밀번호 포함)이 실렸다.
  T194부터 로거를 만든 뒤의 처리되지 않은 오류는 `process_fatal_error` 한 줄에 `message`와 Error일 때 `stack`만 남고, 연결 설정 같은 오류 객체의 속성은 싣지 않는다.
- 서버가 끊는 메시지 없이 사라진 경우(네트워크 유실)는 요청 풀·운영 명령이면 다음 절의 응답 상한이, 마이그레이션 연결이면 아래 T185 절이 다룬다.

## DB가 응답하지 않거나 세션이 끝난 연결 (T182)

요청 풀과 운영 명령(`revoke-sessions`)의 쿼리는 응답을 `BFF_PG_QUERY_RESPONSE_TIMEOUT_MS`(기본 30초)까지 기다린다.
연결을 빌려 주는 자리(`apps/bff/src/platform/db/pool-lease.ts`)가 연결마다 이 상한을 건다. 준비 점검의 연결은 요청 풀과 똑같이 다루되 상한이 2초다(T335).

| 빌려 간 연결에서 생긴 일 | 요청 풀·운영 명령 | 마이그레이션 연결 |
| --- | --- | --- |
| 응답이 상한 안에 오지 않음(서버 사라짐·중간 장비가 패킷을 버림) | 그 쿼리는 `DatabaseResponseTimeoutError`로 실패하고(트랜잭션이면 트랜잭션도 같은 오류로 실패), 연결은 다음 쿼리를 보내지 않은 채 반납 때 버려진다. 다음 요청은 새 연결로 한다 | 상한 없이 기다린다. 서버가 쿼리를 확인한 뒤 사라졌으면 아래 T185 절의 keepalive가 끊는다 |
| 세션을 끝내는 오류(severity `FATAL`·`PANIC`, 예: `57P01`) | 같은 오류로 실패하고, 반납 때 버려진다. 반납이 소켓 닫힘보다 먼저여도 풀로 돌아가지 않는다 | 같음 |
| 그 밖의 오류(제약 위반, `statement_timeout`의 `57014` 등) | 세션이 살아 있으므로 연결은 풀로 돌아간다 | 같음 |

- 상한을 넘길 때마다 `database_query_timeout`(warn, `timeoutMs`)이 1줄 찍힌다. 세션을 끝내는 오류는 위 T180 절의 로그를 따른다.
- 상한은 `BFF_PG_STATEMENT_TIMEOUT_MS`보다 커야 한다. 같거나 작으면 기동하지 않는다. 서버가 문장을 끊는 것(`57014`, 연결은 살아 있음)보다
  먼저 연결을 버리지 않기 위해서다. HikariCP "Rapid Recovery"는 가장 긴 문장의 2~3배 또는 30초 중 긴 쪽을 권한다. 기본값은 문장 상한 10초의 3배다.
- 상한을 넘겨 버린 연결의 서버 세션은, 서버에 닿으면 도는 문장이 끝난 뒤(늦어도 `statement_timeout`) 끝난다. 서버에 닿지 않으면(중간 장비가 패킷을 버림) 문장이 끝난 뒤 T178의 소켓 상한(약 60초)이 끝낸다.
- 망가진 연결의 다음 쿼리는 보내지 않고 처음 원인 오류(`DatabaseResponseTimeoutError` 또는 세션 종료 오류)로 거절한다. 그래서 트랜잭션 안에서 상한을 넘기면
  rollback을 보내지 않고 연결을 버리며, 트랜잭션 호출자는 원인 오류를 그대로 받는다. 서버는 세션이 끝날 때 그 트랜잭션을 되돌린다.
  주기 작업 잠금(T059)을 쥔 연결도 같다. 잠금 해제 쿼리도 같은 원인 오류로 실패하고, 세션이 끝나며 잠금이 풀린다.
- 세션 종료 판단은 서버가 보낸 severity 문자열(ErrorResponse `S` 필드)로 한다. 이 필드는 서버 `lc_messages`에 따라 지역화될 수 있으므로
  서버 `lc_messages`가 영어(기본 `C`·`en_US`)여야 한다. 지역화되면 T180 동작(소켓 닫힘을 반납 전에 봤을 때만 버림)으로 돌아간다.
- 마이그레이션 연결은 응답 상한이 없다. 문장 시간에 상한이 없어(`statement_timeout` 0, 긴 DDL) 응답을 기다린 시간으로 끊김을 가릴 수 없다.
- 커서 쿼리는 이 상한을 거치지 않으므로 빌려 준 연결이 거절한다. 지금은 커서를 쓰지 않는다.
- 풀에서 연결을 얻지 못하는 경우(DB에 닿지 않음)는 지금처럼 `BFF_PG_CONNECT_TIMEOUT_MS`로 실패한다. 응답 상한은 연결을 얻은 뒤의 쿼리에만 걸린다.
- T182 전에는 응답이 오지 않은 연결이 풀 슬롯을 영구히 쥐었다(준비 확인이 포기한 쿼리 포함). 쿼리 도중 세션이 끝난 연결은 소켓 닫힘보다 먼저 반납되면
  풀로 돌아가, 그 연결을 빌린 다음 요청 하나가 `Connection terminated unexpectedly`로 실패할 수 있었다.

## DB 서버가 사라졌을 때 BFF 쪽 연결 (T185)

모든 PG 연결(요청 풀, 준비 점검의 연결, 마이그레이션 연결, 운영 명령 `revoke-sessions`)은 BFF 쪽 소켓에 TCP keepalive를 켠다(`DEAD_SERVER_DETECTION`, `apps/bff/src/platform/db/postgres.ts`).
서버에서 30초 동안 아무것도 받지 않으면 1초 간격으로 10번 확인하고, 답이 없으면 소켓을 끊는다(약 40초). 확인 간격과 횟수는 Node 기본값이다(드라이버가 시작 지연만 넘긴다).
끊긴 연결은 T180 절과 같이 처리된다. 운영(TLS 연결)에서는 `database_connection_error`(warn)가 같은 순간 2줄 찍힌다.
첫 줄은 소켓 오류를 그대로 낸 것(`code: ETIMEDOUT`)이고, 둘째 줄은 pg 클라이언트가 소켓 닫힘에 낸 것(`message: Connection terminated unexpectedly`, code 없음)이다.
평문 연결에서는 `code: ETIMEDOUT` 1줄이다.

| 서버 쪽 사건 | 요청 풀·운영 명령(쿼리 중) | 요청 풀(놀던 연결) | 마이그레이션 연결(긴 DDL 응답 대기) |
| --- | --- | --- | --- |
| 서버가 살아 있고 닿음 | 변화 없음 | 변화 없음 | 변화 없음. 긴 DDL 도중에도 끊기지 않는다(keepalive에는 서버 커널이 답한다) |
| 서버가 끊는 메시지를 보냄 | T180 절 그대로 | T180 절 그대로 | T180 절 그대로 |
| 닿지 않거나 사라짐, 보낸 쿼리는 서버가 이미 확인함(보통) | T182 응답 상한(기본 30초)이 먼저 끊는다(그대로) | 풀 idle 상한(기본 30초)이 먼저 닫는다(그대로) | 약 40초 뒤 `ETIMEDOUT`으로 실패하고, Job이 다시 시도한다 |
| 닿지 않거나 사라짐, 보낸 쿼리를 서버가 확인하기 전 | T182 응답 상한 그대로 | 해당 없음 | keepalive가 돌지 않는다. 재전송 한도(924.6초 이상)가 Job 기한(900초)보다 길어 T185 전과 같이 Job 기한에 끝난다 |

- 이득은 응답 상한이 없는 마이그레이션 연결에 있다. T185 전에는 긴 DDL의 응답을 기다리던 중 서버가 사라지면 Job 기한(`activeDeadlineSeconds` 900초)을 다 썼다.
  이제 약 40초 뒤 실패하고(마이그레이션 잠금 해제 쿼리도 같은 연결이라 거절된다) 실행기가 1로 끝나, Job이 `backoffLimit`만큼 다시 시도한다.
- 보낸 쿼리를 서버가 확인하기 전에 사라진 경우는 보낼 데이터가 남아 있어 keepalive가 돌지 않고, 재전송 한도까지 기다린다.
  Linux 기본값(`tcp_retries2` 15)의 한도는 최소 924.6초(실제로는 더 길다)이고, Job 기한(900초)은 Job 시작부터 세므로 항상 먼저 온다.
  이 경우는 T185 전과 같이 Job 기한에 끝난다.
  BFF가 쓰는 드라이버(`pg`)는 이 시간(`TCP_USER_TIMEOUT`)을 바꾸는 설정을 주지 않는다.
- 표의 30초는 기본값이다. `BFF_PG_QUERY_RESPONSE_TIMEOUT_MS`·`BFF_PG_IDLE_TIMEOUT_MS`를 40초보다 크게 두면 그 칸은 keepalive가 먼저 끊는다.
- 30초는 서버 쪽 keepalive 시작 값(T178 `tcp_keepalives_idle`)과 맞췄다. 서버 쪽은 BFF가 사라졌을 때 서버가 세션을 끝내는 장치이고, 이 절은 그 반대 방향이다.
