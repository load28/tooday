# DB 마이그레이션 규칙

여러 BFF Pod를 롤링 배포한다. 배포 중에는 **옛 코드와 새 코드가 같은 스키마를 동시에 쓴다.**
그래서 모든 마이그레이션은 바로 이전 버전의 코드와 호환되어야 한다.

## 적용 경로

- 개발: BFF가 부팅할 때 적용한다(`BFF_MIGRATE_ON_BOOT` 기본 true).
- 프로덕션: 배포 전 Job이 `bun run migrate`로 한 번 적용한다(Argo CD Sync 훅, `deploy/k8s`). 동기화 순서는
  설정·비밀(sync wave -1) → 마이그레이션 Job(0) → 앱(1)이라, Job이 실패하면 새 코드가 배포되지 않는다.
  Pod는 부팅 때 마이그레이션을 돌리지 않는다. 코드가 아는 마이그레이션이 DB에 빠져 있으면 기동을 거부한다.
  DB가 코드보다 앞선 것(롤링 중 옛 Pod 재시작)은 허용한다.
- Job은 DB 주소 둘을 받는다(T253). `DATABASE_URL`은 표의 소유자 계정이고 마이그레이션이 이 계정으로 붙는다. `APP_DATABASE_URL`은 앱이 쓰는 주소이고, 마이그레이션 뒤에
  이 주소의 로그인 계정을 만들거나 비밀번호를 맞춘다([database.md](../operations/database.md)의 "앱의 권한"). 프로덕션에서 둘 중 하나라도 없으면 DB에 붙기 전에 실패한다.
  개발에서 `APP_DATABASE_URL`이 없으면 계정을 만들지 않는다. 앱의 부팅 때 적용하는 마이그레이션은 계정을 만들지 않는다.
- 마이그레이션 연결의 문장은 테이블·인덱스·행 등 데이터베이스 객체의 잠금을 3초까지만 기다린다(`lock_timeout`, `createPostgresMigrationDatabase`). 잠금을 기다리는 DDL 뒤에는
  그 테이블을 읽고 쓰는 요청이 줄을 서기 때문이다. 트랜잭션 안의 마이그레이션은 0.4초까지만 기다린다(아래 "앱에 먼저 물러난다"). 얻지 못하면 실행기가 쉬었다 다시 하고, 끝내 얻지 못하면 실패해
  Job이 `backoffLimit`만큼 다시 돈다.
  동시 실행을 막는 마이그레이션 잠금(`pg_try_advisory_lock`, `migrateToLatest`)은 이 값을 쓰지 않는다. 잡지 못하면 1초 간격으로 다시 시도하고,
  1시간(3,600번)을 넘기면 실패한다(Flyway `lockRetryCount`와 같은 방식). 막히는 잠금(`pg_advisory_lock`)으로 기다리지 않는 이유는 아래 "트랜잭션" 절에 있다.
- 배포에서는 Job의 `activeDeadlineSeconds`(900초)가 이 1시간보다 먼저 온다. 기한에 닿으면 Job은 실패하고 도는 Pod를 모두 끝낸다.
- 실행기 프로세스가 문장 도중 끝나면(Job 기한, 축출) 커널이 연결을 닫는다. 서버는 다음 소켓 읽기 전까지 이를 모르므로, 마이그레이션 연결은
  문장이 도는 중에도 1초마다 연결을 확인한다(`client_connection_check_interval`). 닫힌 것을 보면 서버가 그 세션을 끝내(`connection to client lost`) 문장이 멈추고, 마이그레이션 잠금과 테이블 잠금이 풀린다.
  이 확인이 없으면 서버는 문장이 끝날 때까지(`statement_timeout` 0) 잠금을 쥐어 다음 배포의 Job이 기다린다.
  노드나 네트워크가 통째로 사라져 연결을 닫는 패킷이 오지 않으면 이 확인만으로는 모른다(PostgreSQL 문서: TCP keepalive 설정이 필요하다).
  그래서 모든 연결(요청 풀 포함)은 서버 소켓에 keepalive(30초 조용하면 10초 간격 3번)와 `tcp_user_timeout`(60초)을 건다(`DEAD_CLIENT_DETECTION`, `postgres.ts`).
  응답이 없으면 서버 커널이 약 60초 뒤 연결을 끊고, 서버가 그 세션을 끝내 잠금이 풀린다. 마이그레이션 연결은 문장이 도는 중에도 위 끊김 확인이 이를 봐서 약 60초에 끝난다.
  요청 풀은 끊김 확인이 없어, 문장이 도는 중이면 그 문장이 `statement_timeout`(기본 10초)으로 끝난 뒤 보내는 오류 응답이 확인되지 않아 다시 약 60초 뒤에 끝난다(기본값이면 약 70초).
  이 설정이 없으면 놀던 연결은 keepalive 기본값까지(OS 기본 2시간 넘게, RDS 기본 파라미터 그룹 약 6분), 응답을 보내던 연결은 재전송 한도까지(약 15분) 남는다.
- 마이그레이션은 `apps/bff/src/platform/db/migrations.ts`에 이름순으로 추가한다. 이미 배포된 마이그레이션은 고치지 않는다.

## 앱의 권한 (`tooday_app`)

- 새 표를 만드는 마이그레이션은 같은 마이그레이션에서 역할 `tooday_app`에 앱이 쓰는 권한만 표 이름을 적어 준다. 필요 없으면 주지 않는다.
  BFF 테스트의 `testDatabase()`는 이 역할의 권한으로 붙으므로, 빠진 권한은 그 표를 쓰는 테스트에서 `permission denied`로 드러난다.
- 준 권한은 `migrations.test.ts`의 `APP_PRIVILEGES`에도 적는다. 표나 권한이 목록과 다르면 테스트가 실패한다. 표마다의 권한은 [database.md](../operations/database.md)에 있다.
- `grant ... on all tables`와 `alter default privileges`는 쓰지 않는다. 감사 기록처럼 좁게 줘야 하는 표까지 말없이 같은 권한을 받는다.
- 함수를 만드는 마이그레이션은 같은 트랜잭션에서 PUBLIC의 실행 권한을 거두고(`revoke execute ... from public`), 필요한 역할에만 준다. PostgreSQL은 새 함수의 실행 권한을 PUBLIC에 기본으로 준다.
  `migrations.test.ts`의 함수 목록에 소유자, 실행할 수 있는 역할, 정의를 적는다. 목록과 다르면 테스트가 실패한다.
- `security definer` 함수는 소유자의 권한으로 돈다. 표의 소유자 것으로 두지 않고, 필요한 권한만 가진 로그인할 수 없는 역할의 것으로 둔다. `search_path`를 함수에 고정하고 `pg_temp`를 끝에 둔다([CREATE FUNCTION](https://www.postgresql.org/docs/16/sql-createfunction.html)의 "Writing `SECURITY DEFINER` Functions Safely").
  소유자를 바꾸려면 자신에게 그 역할을, 그 역할에 스키마의 CREATE를 잠시 주고, 바꾼 뒤 둘 다 거둔다. `0014_prune_audit_events`의 마지막 다섯 문장이 그 순서다. 슈퍼유저로 도는 테스트는 이 두 권한이 빠져도 통과하고, 아래 `CREATEROLE`만 있는 소유자의 테스트가 잡는다.
  이렇게 만든 함수를 고칠 때는 새 마이그레이션에서 지우고 다시 만든다. 표의 소유자는 함수의 소유자가 아니라서 `create or replace`가 `must be owner of function`으로 거부된다.
- 마이그레이션을 돌리는 계정에는 역할을 만들 권한(`CREATEROLE`)이 있어야 한다. RDS 마스터에는 있다. 슈퍼유저여야만 되는 문장은 쓰지 않는다(`migrate.test.ts`가 `CREATEROLE`만 있는 소유자로 모두 적용해 본다).

## 트랜잭션

- 마이그레이션은 하나씩 자기 트랜잭션에서 적용한다(`migrateToLatest`). 하나가 실패하면 그 마이그레이션만 롤백되고,
  앞서 성공한 마이그레이션은 이력에 남는다. 다음 실행은 실패한 마이그레이션부터 다시 한다.
  Flyway의 기본값(`group=false`)과 같다.
- 트랜잭션 안에서 돌 수 없는 문장(`CREATE INDEX CONCURRENTLY` 등)을 쓰는 마이그레이션은 `outsideTransaction: true`를 둔다.
  Rails의 `disable_ddl_transaction!`, Flyway의 `executeInTransaction=false`에 해당한다. 이 마이그레이션은 문장 단위로 적용되므로
  중간에 실패해도 앞 문장은 되돌아가지 않는다. 그래서 다시 실행해도 같은 결과가 나오게 쓴다.
- `CREATE INDEX CONCURRENTLY`는 먼저 시작된 트랜잭션이 끝나기를 기다리고, 이 기다림에도 위 3초 `lock_timeout`이 걸린다.
  실패하면 PostgreSQL은 INVALID 인덱스를 남긴다. 그래서 같은 이름을 `DROP INDEX CONCURRENTLY IF EXISTS`로 지운 뒤 만든다
  (PostgreSQL 문서 "Building Indexes Concurrently").
- `migrate.test.ts`가 전체 목록에서 대상을 뽑아 아래를 본다(T373). 새 마이그레이션도 목록에 더하면 걸린다. 보지 못하는 것은 [T373](../tasks/T373-check-every-migration.md)의 "한계"에 있다.
  - `outsideTransaction` 마이그레이션은 끝날 때까지 앱의 쓰기를 막지 않고, 두 번 돌려도 된다. 나눠 하는 백필처럼 앱을 기다리지 않는 것도 괜찮다.
  - 트랜잭션 안의 마이그레이션은 이미 있던 표의 인덱스를 만들거나 지우거나 다시 만들지 않는다(`0010`부터). 인덱스가 있는 표를 다시 쓰는 `ALTER TABLE`은 인덱스도 다시 만들므로 함께 걸린다. 만드는 동안 쓰기를 막는 시간은 실행기가 줄이지 못한다. 같은 마이그레이션에서 만든 새 표의 인덱스는 괜찮다.
  - `down`이 있고, `up` 앞의 스키마로 되돌린다.
- 다른 실행기가 막히는 잠금 문장으로 마이그레이션 잠금을 기다리면, 그 문장은 기다리는 동안 스냅샷을 쥔다.
  `CREATE INDEX CONCURRENTLY`는 두 번째 스캔 뒤 그보다 오래된 스냅샷이 끝나기를 기다리므로(같은 문서) 두 쪽이 서로를 기다려 교착이 된다.
  그래서 마이그레이션 잠금은 시도 사이에 문장이 없는 재시도로 기다린다.

## 앱에 먼저 물러난다 (T342)

앱이 도는 중에 마이그레이션이 테이블을 잠그므로, 둘이 서로 기다리면 PostgreSQL이 하나를 끊는다. 실행기(`migrateToLatest`)는 본문이 테이블 하나나 둘의 잠금을 잇달아 기다리는 동안 앱보다 먼저 물러난다. 여기까지는 마이그레이션에 적을 것이 없다.
잠금을 쥔 채 일하는 시간은 실행기가 줄이지 못한다. 앱이 이미 기다리고 있으면 그동안 앱의 1초가 먼저 지나 앱이 끊길 수 있으므로, 아래 "지킬 것"은 쓰는 사람이 지킨다.

1. 트랜잭션 안의 마이그레이션마다 본문에 앞서, 현재 스키마에서 이 계정이 소유한 모든 테이블을 `share update exclusive`로 잠근다. 앱의 읽기와 쓰기를 막지 않고, 도는 자동 정리(autovacuum)를 비키게 한다(앱이 쓰는 문장 가운데 `revoke-sessions --all-users`가 PostgreSQL 세션 저장소에서 쓰는 TRUNCATE만 이 잠금이 풀리기를 기다린다). PostgreSQL은 1초(`deadlock_timeout`의 기본값)를
   기다린 뒤에야 자동 정리를 멈추므로 이 잠금은 테이블마다 3초까지 기다린다. 랩어라운드를 막는 자동 정리는 비키지 않는다([25.1.6](https://www.postgresql.org/docs/16/routine-vacuuming.html#AUTOVACUUM)).
   남의 테이블(확장이 만든 것 등)은 고칠 수도 없고 잠글 권한도 없을 수 있어 뺀다.
2. 본문의 잠금은 0.4초까지만 기다린다(`set local lock_timeout`). 사이에 다른 일이 없으면 두 테이블을 잇달아 기다려도 0.8초라, 앱이 교착을 찾기 시작하는 1초([deadlock_timeout](https://www.postgresql.org/docs/16/runtime-config-locks.html#GUC-DEADLOCK-TIMEOUT)의 기본값)보다 먼저 물러난다.
3. 잠금을 얻지 못하면(`55P03` 시간 초과, `40P01` 교착) 그 마이그레이션을 모두 되돌려 테이블 잠금을 놓고, 1초부터 두 배씩 30초까지 쉬며 열 번 다시 한다. 물러날 때마다 `migration_yielded`(warn, `migration`·`code`·`message`·`retryInMs`)를 남긴다.
   다른 오류는 다시 하지 않는다. 쉬는 동안에도 다른 실행기를 막는 마이그레이션 잠금은 쥐고 있다. GitLab의 `with_lock_retries`도 짧은 `lock_timeout`과 쉬었다 다시 하기를 쓴다([문서](https://docs.gitlab.com/development/migration_style_guide/#retry-mechanism-when-acquiring-database-locks)).

트랜잭션 밖의 마이그레이션(`outsideTransaction`)은 3만 한다. 잠금은 3초까지 기다리고, 물러나도 앞 문장은 되돌아가지 않는다. 위 "트랜잭션" 절의 규칙대로 다시 돌려도 되게 쓴다.

한 마이그레이션이 끝내 얻지 못하면 쉬는 시간 181초와 열한 번의 기다림 뒤에 실패한다. Job은 네 번까지 돌지만 `activeDeadlineSeconds`(900초)가 그 모두를 묶으므로, 네 번째가 끝나기 전이나 물러난 마이그레이션이 여럿이면 더 일찍 기한에 닿을 수 있다.
그때 도는 Pod는 `migrations_failed` 없이 끝나고, 까닭은 `migration_yielded`에 남는다.

지킬 것:

- 앱이 쓰는 테이블을 한 마이그레이션에서 셋 이상 세게 잠그지 않는다. 0.4초는 잠금마다 따로 재므로 셋이면 1초를 넘길 수 있다. 마이그레이션을 나눈다.
- 앱의 쓰기를 막는 잠금(`share row exclusive`, `create index`의 `share`)을 잡은 테이블에 같은 마이그레이션에서 더 센 잠금을 잡지 않는다. 그 테이블을 읽은 뒤 쓰는 요청(프로젝트 만들기)과 겹치면
  앱의 쓰기가 1초를 기다리지 않고 바로 교착으로 실패한다(T338).
- 센 잠금을 잡은 뒤에는 다른 일을 하지 않고 바로 끝낸다. 쥔 잠금은 커밋까지 가고, 0.4초는 마이그레이션이 기다린 시간만 잰다. 센 잠금 둘 사이에 0.9초의 일을 두면 앱이 교착으로 끊겼다(리뷰가 로컬에서 한 번 쟀다).
  백필과 `VALIDATE`는 다른 마이그레이션으로 나눈다.
- 백필은 한 문장으로 많은 행을 고치지 않는다. 고친 행의 잠금도 커밋까지 가서, 같은 행들을 다른 순서로 고치는 앱의 요청과 서로 기다릴 수 있다. 10만 행을 한 문장(약 2초)으로 고치며 앱과 때를 맞춰 겹치자 3초일 때와 0.4초일 때 모두 여섯 번 가운데 다섯 번 앱이 끊겼다(리뷰, 로컬).
  적은 행씩 나눠 묶음마다 커밋한다. 트랜잭션 안의 마이그레이션은 끝에 한 번만 커밋하므로 `outsideTransaction`으로 두고, 다시 돌려도 되게 쓴다.
- 1의 잠금도 커밋까지 간다. 오래 도는 마이그레이션 동안에는 어느 테이블에서도 자동 정리가 돌지 못한다.
- `deadlock_timeout`을 0.8초보다 줄인 DB에서는 앱의 요청이 먼저 실패할 수 있다.

## 확장 → 배포 → 축소 (expand / contract)

호환되지 않는 변경은 배포 두 번으로 나눈다.

| 하려는 변경 | 1차 배포 (확장) | 2차 배포 (축소) |
| --- | --- | --- |
| 컬럼 추가 | nullable 또는 기본값이 있는 컬럼 추가. 새 코드가 쓰기 시작 | 필요하면 NOT NULL로 강화 |
| 컬럼 이름 변경 | 새 컬럼 추가 + 양쪽에 쓰기 + 백필 | 옛 컬럼 읽기·쓰기 제거 후 옛 컬럼 삭제 |
| 컬럼·테이블 삭제 | 코드에서 사용 제거 | 컬럼·테이블 삭제. 인덱스가 걸린 컬럼이면 인덱스를 앞선 마이그레이션에서 `CONCURRENTLY`로 먼저 지운다(T373) |
| 제약 추가 | `NOT VALID`로 추가 | `VALIDATE CONSTRAINT` |

외래 키를 더하는 `ALTER TABLE`은 가리키는 표를 먼저, 가리켜지는 표를 나중에 잠근다. 계정 삭제처럼 가리켜지는 표의 행부터 지우는 앱의 쓰기와는 순서가 반대라, 겹치면 교착이 되어
마이그레이션이나 그 요청이 실패한다. 그래서 같은 마이그레이션의 첫 문장으로 가리켜지는 표를 `lock table ... in share row exclusive mode`로 잠근다(T337). `ALTER TABLE`이 그 표에 잡는 것과 같은 잠금이라
([ALTER TABLE](https://www.postgresql.org/docs/16/sql-altertable.html)) 쓰기만 기다리게 하고 읽기는 막지 않는다.
실행기가 먼저 물러나므로(위 절) 이 문장이 없을 때 끊기는 쪽도 앱이 아니라 마이그레이션이다. 이 문장은 계정 삭제와 잠그는 순서를 맞춰 서로 기다릴 일을 줄인다.

외래 키를 지우는 `ALTER TABLE`은 두 표에 읽기까지 막는 `ACCESS EXCLUSIVE`를 잡는다. 앱에는 `projects`와 `tasks`를 서로 다른 순서로 잠그는 트랜잭션이 다 있어, 순서로는 교착을 모두 피할 수 없다. 그래서 마이그레이션이 먼저 물러나게 한다(T338, `0020`). `0020`에는 아래 두 문장이 직접 적혀 있다. 지금은 실행기가 모든 마이그레이션에 같은 일을 하므로 새 마이그레이션에는 적지 않는다.

1. 첫 문장으로 두 표를 `lock table ... in share update exclusive mode`로 잠근다. 앱의 읽기와 쓰기를 막지 않고, 도는 자동 정리(autovacuum)를 비키게 한다. PostgreSQL은 1초(`deadlock_timeout`의 기본값)를 기다린 뒤에야
   자동 정리를 멈추므로, 이 잠금은 기본 3초를 기다려야 한다. 랩어라운드를 막는 자동 정리는 비키지 않는다([25.1.6](https://www.postgresql.org/docs/16/routine-vacuuming.html#AUTOVACUUM)).
2. 이어 `set local lock_timeout = '400ms'`를 두고 외래 키를 지운다. 두 표를 잇달아 기다려도 800ms라, PostgreSQL이 교착을 찾기 시작하는 1초([deadlock_timeout](https://www.postgresql.org/docs/16/runtime-config-locks.html#GUC-DEADLOCK-TIMEOUT)의 기본값)보다 짧다.
   서로 기다리면 마이그레이션이 물러나고 실행기가 다시 한다. `deadlock_timeout`을 이보다 줄인 DB에서는 앱의 요청이 먼저 실패할 수 있다.

외래 키를 지울 때는 더할 때의 `share row exclusive`를 먼저 잡지 않는다. 그 표를 읽은 뒤 쓰는 트랜잭션(프로젝트 만들기)과 겹치면, 마이그레이션이 그 잠금을 쥔 채 `ACCESS EXCLUSIVE`를 기다리는 동안 앱의 쓰기가 1초를 기다리지 않고 바로 교착으로 실패한다.

외래 키와 CHECK는 두 배포의 마이그레이션이 한 Job에서 잇달아 돌아도 된다. `NOT VALID`로 더한 제약도 새 쓰기는 바로 확인하므로
([ALTER TABLE](https://www.postgresql.org/docs/16/sql-altertable.html)의 `ADD table_constraint [ NOT VALID ]`), `VALIDATE`가 볼 것은 그 전에 있던 행뿐이다. 다만 마이그레이션은 둘로 나눈다. 한 트랜잭션에 넣으면 추가할 때의 잠금을 확인이 끝날 때까지 쥔다.
옛 앱이 쓰는 값이 새 제약에 맞는지는 `NOT VALID`로 더하기 전에 본다.

## 금지

- 한 배포에서 컬럼 삭제·이름 변경과 그 컬럼을 쓰지 않는 코드를 함께 내보내기.
- 큰 테이블에 잠금을 오래 잡는 DDL. 인덱스는 `CREATE INDEX CONCURRENTLY`를 쓴다(트랜잭션 밖에서 실행해야 한다).
