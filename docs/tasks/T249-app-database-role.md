# T249 — 앱에 필요한 DB 권한을 역할 하나로 정하고 BFF 테스트를 그 권한으로 돌린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

앱과 마이그레이션 Job은 같은 `DATABASE_URL`로 붙는다(`deploy/k8s/base/bff.yaml`과 `bff-migrate-job.yaml`의 `bff-secrets`). 이 계정은 RDS 마스터이고 모든 표의 소유자다(`deploy/terraform/data-stores.tf`, `secrets.tf`). 앱이 뚫리면 표를 지우고, 구조를 바꾸고, 감사 기록을 고칠 수 있다(`docs/security/incident-response.md` 4절).

계정을 나누려면 앱에 무슨 권한이 필요한지 알아야 하는데 어디에도 적혀 있지 않다. 이 태스크가 그것을 정하고 CI가 지키게 한다.

- [AWS RDS 마스터 계정](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.MasterAccounts.html): "We strongly recommend that you do not use the master user directly in your applications. Instead, adhere to the best practice of using a database user created with the minimal privileges required for your application." 같은 문서의 마스터 권한에 `CREATE ROLE`이 있다.
- [OWASP Database Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Database_Security_Cheat_Sheet.html): "The account should not be the owner of the database as this can lead to privilege escalation vulnerabilities."

86회차 아키텍처 설계가 정했다. 두 단계의 첫째이고, 운영의 로그인 계정과 비밀을 나누는 둘째는 새 태스크로 한다. 같은 회차의 T252(비밀값 검사)와 동시에 진행한다.

## 작업 내용

목적 하나: 앱에 필요한 권한만 가진 역할 `tooday_app`을 만들고, BFF 테스트를 그 권한으로 돌린다.

| 표 | 권한 |
| --- | --- |
| `users`, `projects`, `tasks` | SELECT, INSERT, UPDATE, DELETE |
| `refresh_tokens` | SELECT, INSERT, UPDATE, DELETE, TRUNCATE |
| `sync_counters` | SELECT, INSERT, UPDATE |
| `audit_events` | INSERT |
| `kysely_migration` | SELECT |
| `kysely_migration_lock` | 없음 |

1. 마이그레이션 `0012_app_role`이 로그인할 수 없는 역할을 만들고 위 권한과 스키마 `public`의 USAGE를 준다. 제품 코드에서 바뀌는 것은 이것뿐이다.
2. `testDatabase()`는 표를 비운 뒤 `tooday_app`에 속한 로그인 계정(`tooday_app_test`)의 연결을 돌려준다. 새 테스트는 저절로 이 권한으로 돈다.
3. `ownerDatabase()`는 소유자 연결이다. 표 비우기, 실패를 넣는 트리거, 감사 기록과 스키마 읽기, 세션 끊기처럼 앱이 하지 않는 일이 쓴다.
4. `migrations.test.ts`가 관계의 권한, DB와 사용자 스키마 전체의 권한, 권한을 받은 대상, 함수, 역할의 속성을 목록 전체로 비교한다. `migrate.test.ts`가 슈퍼유저가 아닌 소유자로 모든 마이그레이션을 적용한다.
5. `db-migrations.md`에 새 표의 권한 규칙을, `database.md`에 역할의 뜻과 표를, `README.md`에 테스트 계정을 적는다.

정한 것과 이유:

- **권한은 역할에 주고 로그인 계정에 바로 주지 않는다.** 마이그레이션이 비밀번호를 몰라도 되고, 계정을 바꿔도 권한을 다시 주지 않는다.
- **표마다 적는다.** `grant ... on all tables`와 `alter default privileges`는 감사 표와 다음에 만들 표에 말없이 같은 권한을 준다.
- **역할은 마이그레이션이 만든다.** Terraform을 돌리는 곳에서는 VPC 안의 DB에 붙지 못하고, 표와 권한이 다른 단계로 갈라진다.
- **이미 있는 역할은 그대로 쓴다.** 역할은 서버에 하나라, 로컬처럼 한 서버에 `tooday`와 `tooday_test`가 있으면 두 번째가 반드시 부딪힌다. 두 DB에서 동시에 만들면 `duplicate_object`가 아니라 `unique_violation`(23505)이 난다.
- **감사 표에는 INSERT만 준다.** 앱은 이 표를 읽지 않는다.
- **`projects`에 UPDATE를 준다.** UPDATE 문은 없지만 정리 작업의 `for update of p`가 요구한다.
- **`refresh_tokens`에 TRUNCATE를 준다.** `revokeAll`이 회전과의 경합을 막으려고 고른 방식이고(T168), 앱은 어차피 DELETE로 모든 행을 지울 수 있다.
- **테스트는 `SET ROLE`이 아니라 로그인 계정으로 붙는다.** 연결 옵션으로 역할을 바꾸면 세션 사용자가 여전히 소유자라 되돌아갈 수 있고, 하위 프로세스(`revoke-sessions`)에 넘길 수 없다.
- **`down`은 권한만 거두고 역할은 지우지 않는다.** 다른 DB에 권한이 남아 있으면 `drop role`이 실패한다.

### 설계와 다른 점

- 설계는 `has_table_privilege`로 본 권한을 비교하게 했다. 대신 관계와 열에 적힌 권한(`aclexplode`)을 역할과 PUBLIC의 것만 골라 비교한다. 로컬 PostgreSQL 16에서 `with grant option`과 PUBLIC에 준 열 단위 권한을 `has_table_privilege`는 놓치고 이 방법은 찾았다. 물려받은 권한과 소유는 역할의 속성과 `pg_shdepend`를 보는 테스트가 막는다.
- 시안은 소유자로 바꾸는 시도를 `set role postgres`로 적었다. 로컬 compose의 소유자는 `tooday`라 그 이름이 없고 42501이 아니라 22023이 난다. `PG_TEST_URL`의 사용자 이름을 쓴다.
- 스키마와 역할을 들여다보는 테스트는 소유자 연결로 읽는다. 이유는 아래 "좁은 연결이 가린 것"에 있다.
- DB와 모든 사용자 스키마에서 역할과 PUBLIC이 받은 권한도 같은 방법으로 비교한다(리뷰 R1). 설계의 비교는 `public` 스키마 안만 봤고, 대상 비교가 읽는 `pg_shdepend`에는 PUBLIC에 준 권한이 나오지 않는다. 스키마가 하나 늘기만 해도 실패하므로 `public`만 보는 나머지 비교가 전체를 보는 것이 된다.
- 거부를 보는 문장은 트랜잭션 안에서 돌리고, 거부되지 않으면 되돌린다. 권한이 넓어진 코드에서도 `drop table`이 테스트 DB에 남지 않는다.
- 슈퍼유저가 아닌 소유자에게는 `CREATEROLE`만 준다. 시안에는 `CREATEDB`도 있었다.

## 확인한 것

CI 임시 커밋으로 재고 되돌렸다(실행 51036278541, 51037198995, 리뷰 뒤 51039412266, 51040138393). 좁은 연결로 돌린 BFF 전체 테스트는 1,175개 통과, skip 0이다.

### 권한이 모두 필요한지

설계가 권한을 하나씩 빼고 PostgreSQL을 쓰는 테스트 501개를 돌렸다(실행 51034007700, 시안 코드). 스키마의 USAGE를 뺀 22개 권한은 모두 제품 테스트에서도 실패했다. USAGE는 PUBLIC에 기본으로 있어 동작은 같고 목록 비교만 실패한다. 이 PR의 코드에서는 23개를 하나씩 빼고 목록 비교가 모두 실패하는 것을 다시 봤다.

### 변이

변이마다 새 PostgreSQL 서버를 띄우고 `migrate.test.ts`와 `migrations.test.ts`를 돌렸다. 새 서버를 쓴 것은 역할이 이미 있으면 속성을 바꾼 변이가 드러나지 않기 때문이다. 위의 23개를 더해 60개 중 59개를 잡았다. 그중 아홉은 리뷰 뒤에 더한 것이고, 그때 감사 표, 역할의 속성, 스키마의 CREATE, 소유자 연결 변이도 고친 테스트로 다시 쟀다.

| 바꿈 | 결과 |
| --- | --- |
| 감사 표에 SELECT, UPDATE, DELETE를 하나씩 더하기, `grant all`, `grant ... on all tables` | 잡힘(목록 비교와 거부 테스트) |
| `alter default privileges` | 잡힘(대상 비교) |
| 열 하나에만 SELECT 주기 | 잡힘(목록, 대상 비교) |
| PUBLIC에 감사 표나 그 열 하나의 SELECT 주기 | 잡힘(목록 비교) |
| `with grant option` | 잡힘(목록 비교) |
| 역할에 `login`, `createrole`, `createdb`, `replication`, `bypassrls`, `superuser`, `pg_read_all_data` | 잡힘(속성 비교) |
| 감사 표의 소유자로 만들기 | 잡힘(목록, 대상 비교와 거부 테스트) |
| 스키마 `public`의 CREATE를 역할이나 PUBLIC에 주기, USAGE에 `with grant option` | 잡힘(스키마 비교. CREATE는 거부 테스트도) |
| DB의 CREATE를 역할이나 PUBLIC에 주기 | 잡힘(DB 비교와 거부 테스트) |
| PUBLIC의 임시 표 권한을 거두기 | 잡힘(DB 비교) |
| 다른 스키마 만들기, 그 스키마의 표, CREATE, 감사 기록을 지우는 `security definer` 함수를 PUBLIC에 열기 | 잡힘(스키마 비교) |
| 권한 없이 새 표 더하기, 뷰 더하기 | 잡힘(목록 비교). `DatabaseSchema`에 적으면 컴파일도 실패 |
| `public`에 함수 더하기 | 잡힘(함수 비교) |
| `exception` 줄을 빼기, `unique_violation`만 남기기 | 잡힘(두 번째 DB) |
| `duplicate_object`만 남기기 | **살아남음** |
| `testDatabase()`가 소유자 연결을 돌려주기 | 잡힘(거부 테스트 12개 모두) |
| 슈퍼유저만 되는 문장(`disable trigger all`) 더하기 | 잡힘(슈퍼유저가 아닌 소유자만) |

살아남은 하나는 역할이 없는 서버에서 두 DB의 마이그레이션이 같은 순간에 역할을 만들 때만 갈린다. 테스트가 도는 서버에는 다른 DB가 이 역할에 기대고 있어 지우고 다시 만들 수 없으므로 테스트로 두지 않았다. 로컬 PostgreSQL 16에서 두 세션을 겹쳐, `duplicate_object`만 두면 23505로 실패하고 둘 다 두면 지나가는 것을 확인했다.

### 좁은 연결이 가린 것

`information_schema.columns`는 권한이 있는 열만 보여 준다. 스키마를 `DatabaseSchema`와 비교하는 기존 테스트를 좁은 연결로 돌리면 권한 없이 더한 표를 놓친다. 변이의 결과에서 찾았고, 스키마와 역할을 들여다보는 테스트는 소유자 연결로 읽게 했다. 고친 뒤 권한 없는 새 표를 두 테스트가 모두 잡는다.

## 한계

- **운영은 아직 좁아지지 않는다.** 로그인 계정과 비밀을 나누는 다음 태스크까지 운영의 앱은 마스터로 붙는다. 런북의 "앱의 DB 계정이 이 표의 소유자라"는 문장도 그대로 사실이다.
- 역할은 서버의 것이다. `pg_dump`로 DB 하나만 다른 서버에 옮기면 역할이 없어 GRANT가 실패한다.
- 다른 속성으로 만들어 둔 `tooday_app`이 이미 있으면 마이그레이션은 알리지 않고 지나간다. 운영은 이 마이그레이션이 처음 만든다.
- 앱은 여전히 모든 사용자의 행을 읽고 고칠 수 있다. 표 단위까지만 좁힌다.
- PUBLIC의 기본 권한(DB 접속, 임시 표)은 거두지 않는다.
- 진짜 RDS에서는 돌려 보지 않았다. AWS 문서의 권한과 흉내 낸 계정으로만 봤다.

## 완료 기준

- [x] BFF 전체 테스트가 `testDatabase()`의 좁은 연결로 통과하고 skip이 0이다
- [x] `public`의 모든 관계에서 역할과 PUBLIC이 받은 권한이 목록과 같고, 표를 더하면 컴파일도 막는다
- [x] DB와 모든 사용자 스키마에서 역할과 PUBLIC이 받은 권한이 목록과 같고, `public` 말고 다른 스키마가 없다
- [x] 역할이 권한을 받은 대상이 `public` 스키마와 표 일곱뿐이고 소유한 것과 실행할 수 있는 함수가 없다
- [x] 역할에 로그인을 포함한 속성과 속한 역할이 없다
- [x] 감사 기록을 읽고 고치고 지우기, 표를 만들고 바꾸고 지우기, 스키마 만들기, 소유자로 바꾸기, 역할 만들기가 42501로 거부된다
- [x] 슈퍼유저가 아닌 소유자로 모든 마이그레이션이 적용되고, 역할이 이미 있는 서버에도 적용된다
- [x] 제품 코드에서 바뀐 것은 마이그레이션뿐이다
- [x] 설계의 변이를 실측한다(살아남은 것은 위에 이유를 적었다)
- [x] 임시 커밋 되돌림(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: load28/tooday 86회차 개선 회차의 PR1, T249(앱의 DB 권한을 역할 tooday_app 하나로 좁힌다) 개발을 맡습니다. 보고와 문서는 한글로 씁니다.
>
> 설계: [중략] "PR1 T249" 절과 "두 PR 공통" 절. 시안은 같은 폴더의 T249-prototype.diff입니다. 시안은 참고이며, 노트의 합격 기준이 기준입니다. [중략]
>
> 특히 볼 것: 권한 비교가 고른 표본이 아니라 목록 전체인지, testDatabase()가 좁은 연결을 돌려주는지, 슈퍼유저가 아닌 소유자로 모든 마이그레이션이 적용되는 테스트, "아직 운영의 앱은 이 역할을 쓰지 않는다"는 문장, 런북 218행을 그대로 두는 것. [중략]
>
> **Claude(개발)**: 설계에 동의합니다. 시안을 바탕으로 하되 이미 고칠 점이 몇 개 보입니다. 작업 환경에 의존성이 없어서 SQL은 로컬 PostgreSQL 16으로, 나머지는 CI로 확인하겠습니다.

## 작업 로그

- 2026-12-22: 태스크를 만들고 구현과 테스트를 작성했다. 작업 환경에는 `node_modules`가 없어 CI에서 검증한다. 권한 비교와 거부 코드, `down`의 SQL은 로컬 PostgreSQL 16의 버리는 클러스터에서 먼저 확인했다.
- 2026-12-22: CI 임시 커밋으로 전체 테스트와 변이 51개를 재고 되돌렸다. 스키마 비교 테스트가 좁은 연결에서 약해진 것을 찾아 소유자 연결로 바꾸고, 관계된 변이를 다시 쟀다. AWS, OWASP, PostgreSQL 문서의 문구는 직접 읽어 확인했다.
- 2026-12-22: 리뷰와 아키텍처 대조를 반영했다. DB와 사용자 스키마 전체의 권한을 비교하고(R1), 이 권한으로 붙는 것이 BFF 테스트뿐이라고 문장을 고쳤다(R2). 감사 기록의 UPDATE를 거부하는 문장은 `event`를 읽어 SELECT가 없으면 언제나 거부됐으므로 값을 넣는 문장으로 바꾸고, 스키마 만들기의 거부를 더했다. 요청 풀을 보는 `postgres.test.ts`의 테스트도 앱 계정으로 붙는다(S1). 새 변이 아홉을 CI 임시 커밋으로 재고 되돌렸다.
