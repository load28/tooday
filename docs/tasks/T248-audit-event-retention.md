# T248 — 1년이 지난 감사 기록을 DB 함수가 지운다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

감사 기록(`audit_events`)의 보존 기간을 1년으로 정했지만([T246](T246-account-audit-events.md)) 지우는 작업이 없다(`docs/security/incident-response.md`의 "감사 기록"). 표에는 계정을 지운 사람의 `user_id`도 남는다.

앱의 DB 계정은 이 표에 INSERT만 할 수 있다([T249](T249-app-database-role.md), [T253](T253-separate-app-database-login.md)). 앱에 DELETE를 주면, 앱이 뚫렸을 때 기록을 지울 수 없게 한 것이 되돌아간다.

표준:

- NIST SP 800-53 Rev. 5([NIST 카탈로그 5.2.0](https://github.com/usnistgov/oscal-content/blob/main/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json)) AU-11: "Retain audit records for [기간] to provide support for after-the-fact investigations of incidents". 기간은 조직이 정한다.
- 같은 문서 AU-9(4): "Authorize access to management of audit logging functionality to only [특권 사용자나 역할의 일부]". 앱은 여기에 들지 않는다.
- [PostgreSQL 16 CREATE FUNCTION](https://www.postgresql.org/docs/16/sql-createfunction.html): "`search_path` should be set to exclude any schemas writable by untrusted users", "write `pg_temp` as the last entry in `search_path`", "To avoid having a window where the new function is accessible to all, create it and set the privileges within a single transaction."
- [PostgreSQL 16 ALTER FUNCTION](https://www.postgresql.org/docs/16/sql-alterfunction.html): "To alter the owner, you must be able to `SET ROLE` to the new owning role, and that role must have `CREATE` privilege on the function's schema."

88회차 아키텍처 설계가 정했다. 같은 회차의 T255(External Secrets의 AWS 권한)와 동시에 진행한다.

## 작업 내용

목적 하나: 1년이 지난 감사 기록을 지운다. 앱은 지우는 함수를 부를 권한만 갖는다.

1. 마이그레이션 `0013_audit_events_occurred_at`: `occurred_at` 인덱스를 `CONCURRENTLY`로 만든다.
2. 마이그레이션 `0014_prune_audit_events`: 로그인할 수 없는 역할 `tooday_audit_retention`에 `audit_events`의 SELECT와 DELETE만 주고, 이 역할이 소유하는 `security definer` 함수 `prune_audit_events(batch_size)`를 만든다. PUBLIC의 실행 권한을 거두고 `tooday_app`에만 준다. 모두 한 트랜잭션이다.
3. `platform/db/audit-retention.ts`: 켤 때 한 번과 하루에 한 번, 5,000행씩 최대 100배치까지 함수를 부른다. 배치가 꽉 차지 않으면 멈춘다. 지운 것이 있으면 `audit_events_pruned`, 실패하면 `audit_events_prune_failed`를 남긴다. 여러 Pod가 겹치면 한 곳만 돈다.
4. 테스트: `public`의 함수 전체를 소유자, 실행할 수 있는 역할, 정의까지 목록과 비교한다. 새 역할의 속성, 멤버, 가진 것도 비교한다.
5. `incident-response.md`, `database.md`, `db-migrations.md`의 틀리게 되는 문장을 고치고 새 로그와 함수를 만드는 규칙을 적는다.

정한 것과 이유:

- **보존 기간은 함수 안에만 둔다.** 앱이 줄일 수 없다. 바꾸려면 마이그레이션이 필요해 리뷰를 거친다. 인자는 한 번에 지울 행 수뿐이라, 넓게 줘도 지워지는 것은 이미 1년이 지난 행이다.
- **함수를 표의 소유자 것으로 두지 않는다.** 표의 소유자는 RDS 마스터라, 함수가 마스터의 권한으로 돌게 된다.
- **본문은 `begin atomic`이다.** 만들 때 이름을 풀어 두므로 부르는 쪽의 `search_path`나 임시 표로 바꿔치기할 수 없다. 이 함수가 쓰는 열을 지우려 하면 PostgreSQL이 막는다.
- **함수에 시간대를 UTC로 고정한다.** `interval '1 year'`는 세션의 시간대로 계산한다. 윤년의 2월 29일 근처에서 세션 시간대를 바꾸면 기준이 하루 옮겨진다.
- **지울 행은 `id = any(array(select ... limit n))`로 고른다.** `id in (select ... limit n)`은 인덱스가 있어도 표 전체를 읽는다. 아래에 쟀다.

기각한 대안:

- 행 보안 정책으로 앱에 1년이 지난 행의 DELETE만 주기: 표의 소유자는 정책을 건너뛴다. 개발 서버는 소유자로 붙으므로, 정책을 믿고 조건을 뺀 문장이 표 전체를 지운다. 조건을 넣으면 기간이 두 곳에 적힌다.
- 소유자 비밀로 도는 CronJob: 배포 때만 쓰던 소유자의 비밀을 날마다 쓰게 된다.
- `pg_cron`: RDS 파라미터 그룹과 재부팅이 필요하고 로컬과 CI에 없는 길이 생긴다. 함수는 그대로 쓸 수 있어 뒤에 옮길 수 있다.
- 달마다 파티션을 나누고 통째로 지우기: 다음 파티션을 미리 만들지 못하면 기록을 넣는 문장이 실패한다. 기록은 `users` 변경과 한 트랜잭션이라 가입과 비밀번호 변경까지 멈춘다.

### 설계와 다른 점

- `startAuditRetention`의 `runJob`은 필수 인자다(아키텍처 제안). 선택이면 `index.ts`에서 빠뜨려도 잠금 없이 돌 뿐 아무도 모른다. 겹쳐 돌아도 지워지는 행은 같다. 다른 두 주기 작업은 선택 그대로다.
- `0010`의 CONCURRENTLY 테스트 둘을 인덱스 목록 하나로 묶어 `0013`도 같은 테스트를 지난다. 남은 INVALID 인덱스를 다시 만드는 테스트도 함께 쓴다.
- 배치마다 돌려받은 수를 kysely 플러그인으로 모아 비교한다. 설계에서 살아남은 "꽉 차지 않아도 계속 부르기"를 잡는다.
- 지우기가 실패했을 때의 로그 테스트를 더했다. 배치 크기에 음수를 넣어 PostgreSQL의 진짜 오류를 쓴다.
- `index.test.ts`는 비어 있는 포트를 받는다(`BFF_PORT=0`). 로그를 보면 바로 자식을 죽이고, 보지 못하면 같은 파일의 다른 테스트처럼 30초에 끝낸다. 종료 코드는 보지 않는다. 지웠다는 로그가 종료 신호를 받을 준비보다 먼저 나올 수 있기 때문이다.

## 확인한 것

### 지울 행을 고르는 문장

설계가 로컬 PostgreSQL 16에서 쟀다. 250만 행 가운데 21만 9천 행이 1년이 지났고, 5,000행씩 세 번 지웠다.

| 문장 | 인덱스 | 한 번 | 표를 읽는 방법 |
| --- | --- | --- | --- |
| `in (...)` | 없음 | 726~863ms | 전체 두 번 |
| `in (...)` | `occurred_at` | 315~402ms | 전체 한 번 |
| `any(array(...))` | `occurred_at` | 34~49ms | 인덱스만 |

인덱스는 53MB, 표는 201MB였다. CI에서는 1만 행으로 표 전체를 읽는 횟수가 0인 것을 본다. PostgreSQL은 이 수를 연결마다 모았다가 보내므로, 한 트랜잭션에서 부르기 전과 뒤의 차이를 센다.

### 앱의 계정으로 할 수 있는 것

설계가 로컬 PostgreSQL 16에서 앱의 로그인 계정으로 해 봤다. 1년이 지나지 않은 행 지우기, 직접 `delete`, 새 역할이 되기, 함수를 바꾸거나 새로 만들기는 모두 거부된다. 같은 이름의 임시 표와 임시 `now()`를 만들고 `search_path`를 바꿔 불러도 임시 표와 진짜 표가 그대로다.

### 변이

CI 임시 커밋으로 40개를 재고 되돌렸다(실행 51068856468). 38개를 잡았다. 리뷰 뒤에 `runJob`을 필수로 바꾸고 잠금 없이 켜는 변이만 다시 쟀다(실행 51071339086). 변이마다 DB와 `tooday`로 시작하는 역할을 모두 지우고 마이그레이션과 감사 기록 보존의 테스트를 돌렸고, 앱 코드의 변이는 타입 검사도 돌렸다.

| 바꿈 | 결과 |
| --- | --- |
| `security definer`, `search_path`, 시간대를 하나씩 빼기 | 잡힘. 뒤의 둘은 정의 비교만 잡는다 |
| 11개월, 13개월, 부등호 뒤집기, 순서 빼기, `limit` 빼기 | 잡힘 |
| `365 days`로 바꾸기 | 잡힘(정의 비교만) |
| `any(array())`를 `in ()`으로 | 잡힘(전체 읽기 횟수와 정의 비교) |
| PUBLIC의 실행 권한 남기기, 앱의 실행 권한 빼기, `with grant option`으로 주기, 소유자를 그대로 두기 | 잡힘 |
| 새 역할에 스키마의 CREATE나 멤버십 남기기, UPDATE나 `users`의 권한도 주기, `login`으로 만들기 | 잡힘 |
| 소유자를 바꿀 때 SET이나 CREATE를 주지 않기 | 잡힘(`CREATEROLE`만 있는 소유자의 테스트만) |
| 앱에 DELETE 권한 주기 | 잡힘 |
| `0013` 빼기, `concurrently` 빼기, 먼저 지우는 문장 빼기, 트랜잭션 안에서 돌리기 | 잡힘 |
| 앱: 한 배치만, 꽉 차지 않아도 계속 부르기, 0행일 때만 멈추기, 최대 배치 무시, 기본 배치 1,000행 | 잡힘 |
| 앱: 지운 로그 빼기, 0행에도 로그, 실패 로그의 이름 바꾸기 | 잡힘 |
| `index.ts`에서 켜지 않기 | 잡힘(`index.test.ts`의 새 테스트만) |
| `runJob`을 넘겨받고 쓰지 않기, `stopJobs`에서 빼기 | 잡힘(타입 검사의 쓰지 않는 변수만) |
| `index.ts`에서 잠금 없이 켜기 | 잡힘(타입 검사의 빠진 인자만) |
| 최대 배치의 기본값을 10으로 바꾸기 | **살아남음** |
| 주기를 한 주로 바꾸기 | **살아남음** |

살아남은 둘의 이유:

- 최대 배치의 기본값은 5만 행이 넘게 밀려야 결과가 갈린다. 배치 수를 지키는 것은 작은 값으로 본다.
- 주기의 기본값은 하루가 지나야 갈린다. 다른 두 주기 작업의 기본 주기도 테스트가 보지 않는다.

### DB 하나만 다른 서버로 옮기기

로컬 PostgreSQL 16의 서버 둘에서 `CREATEROLE`만 있는 소유자로 `pg_dump` 결과를 `psql`로 넣었다.

| 복원 전에 한 것 | 함수의 소유자 | 실행 권한 |
| --- | --- | --- |
| 역할 둘만 만들기 | 표의 소유자(오류 하나가 나고 계속된다) | 소유자, `tooday_app` |
| 위에 더해 복원 뒤 `0014`의 마지막 다섯 문장 | `tooday_audit_retention` | 원래와 같음 |
| 역할 둘을 만들고 SET과 CREATE를 미리 주기 | `tooday_audit_retention` | **PUBLIC에 남고 `tooday_app`에는 없음** |

그래서 `database.md`에는 둘째 순서를 적는다.

## 한계

- 진짜 RDS에서는 돌리지 않았다. RDS 마스터는 슈퍼유저가 아니고 `CREATEROLE`이 있다([rds_superuser](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Roles.rds_superuser.html)). 그 모양의 소유자로만 확인했다.
- 지운 행은 자동 백업에 7일 더 남는다(`backup_retention_period = 7`). 손으로 만든 스냅샷과 마지막 스냅샷에는 지울 때까지 남는다.
- 하루에 한 번이라 1년이 지나고 하루쯤 더 남을 수 있다. 앱이 꺼져 있는 동안은 지우지 않는다.
- 지우기가 며칠째 실패하는 것을 알리는 경보는 없다. `audit_events_prune_failed`만 남는다.
- 앱이 뚫리면 이 함수를 부르지 않게 만들 수는 있다. 기록이 더 오래 남을 뿐이다. `batch_size`에 `null`을 넣으면 1년이 지난 행을 한 번에 모두 지운다.
- 표의 소유자는 여전히 모든 행을 지울 수 있고, 새 역할의 ADMIN이 있어 그 역할을 자신에게 줄 수도 있다.
- 같은 서버에 다른 계정이 만든 `tooday_audit_retention`이 이미 있으면 `0014`가 멈춘다. 운영은 DB 하나, 마스터 하나라 해당하지 않는다.
- `pg_get_functiondef`의 글자는 PostgreSQL 주 버전에 따라 달라질 수 있다. 인덱스와 제약의 정의 비교와 같은 성질이다.
- 이 PR의 `index.test.ts`는 새 작업을 켜는 것만 본다. 다른 두 주기 작업을 켜는 자리를 보는 테스트는 여전히 없다.

## 완료 기준

- [x] 1년에서 1분 지난 행은 지워지고 1분 모자란 행은 남는다
- [x] 앱의 로그인 계정으로 켠 BFF가 오래된 행을 지운다
- [x] `public`의 함수 전체가 소유자, 실행할 수 있는 역할, 정의까지 목록과 같고 PUBLIC에 실행 권한이 없다
- [x] 새 역할은 로그인할 수 없고, 가진 것은 `audit_events`의 SELECT와 DELETE, 함수 하나뿐이고, 권한을 쓸 수 있는 멤버가 없다
- [x] `tooday_app`의 `audit_events` 권한은 INSERT 그대로다
- [x] 슈퍼유저가 아닌 소유자가 모든 마이그레이션을 적용한다
- [x] 1만 행에서 지울 때 표 전체를 읽는 횟수가 0이다
- [x] BFF 전체 테스트가 skip 0으로 통과한다
- [x] 설계의 변이를 실측한다(살아남은 것은 위에 이유를 적었다)
- [x] 임시 커밋 되돌림(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: tooday(github.com/load28/tooday) 88회차 개선의 PR1, T248 "1년이 지난 감사 기록을 지운다"의 개발을 맡습니다. PR 하나를 열고 CI가 초록인 것을 확인한 뒤 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> 노트에서 특히 볼 것
> - "개발에게 넘길 확인 사항" 전부(pg_stat_xact 세는 법, 시안 테스트 정리, index.test.ts의 포트와 기다리는 상한).
> - 살아남은 변이 둘. 0013의 concurrently 빼기는 0010의 테스트를 두 마이그레이션이 함께 쓰면 잡힐 것이라는 예상만 있으니 직접 잽니다. "꽉 차지 않아도 계속 부르기"도 잡을 길이 있는지 봅니다.
> - "고칠 문서"의 틀리게 되는 문장. 보존 기간 1년은 함수 안에만 있어야 합니다. [중략]

> **Claude(개발)**: 설계에 동의합니다. 살아남은 변이 둘은 `0010`의 테스트를 인덱스 목록으로 함께 쓰는 것과 배치마다 돌려받은 수를 비교하는 것으로 잡아 봅니다.

> **Claude(코디네이터, 리뷰와 아키텍처 대조 전달)**: #270 리뷰와 아키텍처 대조 결과를 전합니다. 코드·마이그레이션·테스트에는 필수 지적이 없고, 설계와 다르게 한 넷에는 아키텍처가 모두 동의했습니다.
>
> 필수 R1(리뷰): database.md가 DB 하나만 다른 서버로 옮길 때 역할을 먼저 만들라고만 적습니다. 그대로 해 보니 지우는 함수가 표 소유자의 권한으로 돌게 남았습니다. 복원 뒤 0014의 마지막 다섯 문장을 돌려야 한다고 적습니다. 리뷰어가 이 순서를 직접 돌려 확인했습니다.
>
> 제안(아키텍처): runJob을 필수 인자로 바꾸면 index.ts에서 잠금을 빠뜨릴 때 타입 검사가 실패합니다. 리뷰는 살아남은 변이 셋을 그대로 두어도 된다고 했습니다. 의견이 갈리는데, 저는 원칙(구조로 막기)에 맞고 바뀌는 곳이 작으므로 반영하는 쪽으로 정합니다. 다른 두 주기 작업까지 넓히지는 마세요. [중략]

> **Claude(개발)**: 둘 다 동의합니다. R1은 로컬에서 그대로 재현했고, 권한을 미리 주는 방법은 PUBLIC의 실행 권한이 남는 것까지 확인했습니다. `runJob`은 이 작업만 필수로 바꿉니다.

## 작업 로그

- 2026-12-22: 태스크를 만들고 시안을 바탕으로 구현, 테스트, 문서를 작성했다. 작업 환경에는 `node_modules`가 없어 CI에서 검증한다. `0014`의 적용, 되돌리기, 다시 적용은 로컬 PostgreSQL 16의 버리는 클러스터에서 `CREATEROLE`만 있는 소유자로 확인했다. NIST와 PostgreSQL 문서의 문구는 직접 읽었다.
- 2026-12-22: CI에서 BFF 전체 테스트(1,220개 통과, skip 0)를 확인했다. 임시 커밋으로 변이 40개를 재고 되돌렸다.
- 2026-12-22: 리뷰와 아키텍처 대조를 반영했다. DB 하나만 옮기는 순서를 로컬 PostgreSQL 16에서 다시 돌려 보고 `database.md`에 적었다. `runJob`을 필수로 바꾸고, 잠금 없이 켜는 변이가 타입 검사에서 실패하는 것을 CI 임시 커밋으로 재고 되돌렸다.
