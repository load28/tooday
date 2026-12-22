# T253 — 앱과 마이그레이션의 DB 계정을 나눈다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

앱과 마이그레이션 Job이 같은 비밀을 받는다. `deploy/k8s/base/bff.yaml`과 `bff-migrate-job.yaml`의 `envFrom`이 둘 다 `bff-secrets`이고, 그 `DATABASE_URL`은 RDS 마스터다(`deploy/terraform/secrets.tf`).

- 앱이 뚫리거나 앱의 비밀이 새면 표를 지우고 감사 기록을 고칠 수 있다(`docs/security/incident-response.md` 4절).
- Job은 DB만 쓰는데 JWT 키, 이메일 해시 키, Redis 비밀번호도 받는다.
- T249가 앱에 필요한 권한을 역할 `tooday_app`으로 정하고 테스트를 그 권한으로 돌렸지만, 운영에는 그 권한으로 붙는 계정이 없다.

표준:

- [AWS RDS 마스터 계정](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.MasterAccounts.html): 앱에서 마스터를 직접 쓰지 말고 필요한 권한만 가진 사용자를 쓴다(원문은 [T249](T249-app-database-role.md)에 있다).
- [PostgreSQL CREATE ROLE](https://www.postgresql.org/docs/16/sql-createrole.html): "The password will be transmitted to the server in cleartext, and it might also be logged in the client's command history or the server log.", "If the presented password string is already in MD5-encrypted or SCRAM-encrypted format, then it is stored as-is regardless of `password_encryption`".
- [PostgreSQL 16 Role Attributes](https://www.postgresql.org/docs/16/role-attributes.html): `CREATEROLE` 사용자는 자기가 만든 역할의 ADMIN을 저절로 받아 비밀번호를 바꿀 수 있다.
- [AWS Secrets Manager 회전 전략](https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html): 번갈아 쓰는 두 사용자는 "appropriate for databases with permission models where one role owns the database tables and a second role has permission to access the database tables"이고 "applications that require high availability"에도 맞는다.

87회차 아키텍처 설계가 정했다. 같은 회차의 T254(없는 이메일 로그인의 계약 테스트)와 동시에 진행한다.

## 작업 내용

목적 하나: 운영의 앱은 `tooday_app`에만 속한 로그인 계정으로 붙고, 소유자 계정은 마이그레이션 Job만 쓴다.

1. `platform/db/app-login.ts`의 `ensureAppLogin`이 한 트랜잭션에서 계정을 만들고(없으면), 역할에 넣고, 역할보다 넓은 계정이면 던지고, 비밀번호를 SCRAM 검증값으로 맞춘다.
2. `platform/config.ts`의 `loadAppLogin`이 `APP_DATABASE_URL`에서 사용자와 비밀번호를 꺼낸다. 프로덕션에서 없으면 실패하고, 개발에서 없으면 계정을 만들지 않는다. 오류 문구에 값을 넣지 않는다.
3. `migrate.ts`가 마이그레이션 뒤에 계정을 맞추고 `app_login_ready`(계정 이름만)를 남긴다.
4. 테스트 계정 `tooday_app_test`도 같은 함수가 만든다(`db/testing.ts`).
5. 매니페스트: Job은 소유자의 비밀 `bff-migrate-secrets`와, `bff-secrets`의 `DATABASE_URL` 키 하나만 받는다. 앱의 매니페스트는 바뀌지 않는다.
6. Terraform: 앱 계정의 비밀번호와 비밀 `tooday/<환경>/bff-migrate`를 만든다. `bff`의 `DATABASE_URL`은 `tooday_app_1`의 주소가 된다.
7. 운영 이미지 검사가 Job에는 두 주소만, 앱에는 앱 계정의 주소를 준다.
8. 문서: 계정의 표(`database.md`), Job의 두 주소(`db-migrations.md`), 비밀 둘과 옮기는 순서와 되돌리는 순서(`deployment.md`), 회전과 감사 기록(`incident-response.md`).

정한 것과 이유:

| 정할 것 | 고른 것 | 고르지 않은 것과 이유 |
| --- | --- | --- |
| 계정을 만드는 곳 | 마이그레이션 Job. DB에 닿고 소유자 권한이 있고 앱보다 먼저 돈다 | Terraform의 PostgreSQL 공급자는 DB가 사설망이라 붙지 못한다. IAM 인증은 연결마다 토큰을 만들게 풀을 바꿔야 하고 로컬과 CI에 없는 길이 생긴다. 회전 Lambda는 첫 계정을 만들지 않는다 |
| Job이 앱의 계정을 아는 길 | 앱이 읽는 바로 그 키를 읽는다 | 비밀번호를 두 비밀에 적으면 회전 때 하나만 바꿔 어긋날 수 있다. 앱의 비밀 전체를 주면 JWT 키까지 받는다 |
| 비밀번호를 보내는 모양 | SCRAM-SHA-256 검증값(`psql \password`와 같은 방식) | 원문은 `log_statement=ddl`이거나 문장이 실패하면 DB 로그에 남는다 |
| 두 비밀의 키 이름 | 둘 다 `DATABASE_URL` | 새 이름은 옛 이미지의 `migrate.ts`가 모른다 |
| 이미 있는 계정 | `tooday_app`에만 속하고 다른 권한, 속성, 소유와 그 역할을 남에게 줄 권한이 없을 때만 받는다 | 그대로 받으면 앱의 비밀에 마스터를 적어 두어도 배포된다 |
| 소유자의 비밀 | `ignore_changes`를 두지 않는다 | 두면 RDS의 비밀번호와 비밀이 갈라진다 |
| 계획된 회전 | 계정 이름을 번갈아 쓴다(`tooday_app_1` ↔ `tooday_app_2`) | 같은 계정의 비밀번호를 바꾸면 재시작이 끝날 때까지 옛 Pod의 새 연결이 실패한다 |

### 설계와 다른 점

- **속한 역할을 비교할 때 같은 역할을 한 번만 센다.** PostgreSQL 16은 역할을 준 계정마다 멤버십 행을 따로 둔다. 로컬 PostgreSQL 16에서 소유자와 슈퍼유저가 `tooday_app`을 한 번씩 주면 행이 둘이 되고, 시안의 비교는 이 계정을 넓다고 거절했다. 마이그레이션을 돌리는 계정을 바꾸면 운영에서도 그럴 수 있다. 두 계정이 번갈아 맞추는 경우를 테스트에 넣었다.
- 풀 수 없는 퍼센트(`%zz`)가 든 주소도 같은 ConfigError로 거절한다. 시안은 변수 이름이 없는 `URI malformed`로 끝났다.
- `loadDatabaseUrl()`을 `loadAppLogin()`보다 먼저 부른다. 기존 `migrate.test.ts`의 문구가 그대로 맞는다.
- **유출이면 앱을 다른 계정으로 옮기고 샌 계정을 지운다.** 설계는 계정 이름을 그대로 두고 비밀번호만 바꾸게 했다. 리뷰와 아키텍처가 로컬 PostgreSQL 16에서, 샌 계정에 열려 있던 연결이 새 비밀번호를 다시 바꿔 공격자는 남고 앱이 쫓겨나는 것을 재현했다(R1).
- `tooday_app`을 남에게 줄 권한(admin option)을 가진 계정도 거절한다. 시안의 조건은 역할의 이름만 봤다(리뷰 S1).
- 렌더한 production overlay에서 워크로드마다 비밀을 받는 자리 전체를 정해 둔 목록과 비교한다(`scripts/ci/check-workload-secrets.ts`, R2). 설계의 매니페스트 테스트는 `base`의 컨테이너 하나씩만 봐서, 두 번째 컨테이너, initContainer, overlay의 patch로 비밀을 더해도 통과했다. 이름에 `secret`이 든 키를 모두 찾으므로 자리의 종류를 따로 적지 않는다. 모르는 참조 방식은 앞 단계의 참조 검사(T220)가 거절한다.

## 확인한 것

CI 임시 커밋으로 재고 되돌렸다(실행 51052200021, 51053385867, 리뷰 뒤 51056237924). BFF 전체 테스트는 1,203개 통과, skip 0이다. 운영 이미지 검사의 일곱 단계와 Terraform 테스트도 통과했다.

### 변이

`app-login.test.ts`, `config.test.ts`, `migrate.test.ts`로 31개를 하나씩 쟀고 모두 실패한다.

| 바꿈 | 실패한 테스트 수 |
| --- | --- |
| `grant tooday_app` 빼기 / 넓은 계정 검사 빼기 / 트랜잭션 빼기 | 4 / 12 / 9 |
| 비밀번호를 바꾼 뒤에 검사하기 / 원문 비밀번호 보내기 / 새 계정일 때만 비밀번호 바꾸기 | 1 / 1 / 2 |
| `login` 빼기 / 이미 있어도 `create role` | 3 / 15 |
| 속성 다섯을 하나씩 빼기(superuser, createrole, createdb, replication, bypassrls) | 1 / 1 / 2 / 1 / 1 |
| 역할 조건 빼기 / `tooday_app`이 들어 있기만 하면 받기 / 같은 역할을 두 번 세기 / admin option 조건 빼기 | 1 / 1 / 1 / 1 |
| 권한과 소유 조건 빼기 / 권한만 보기 / 공유 객체의 권한은 빼고 보기 | 3 / 1 / 1 |
| `loadAppLogin`: 프로덕션에서도 없어도 되기 / 비밀번호 규칙 빼기 / 공백 허용 / 빈 사용자 허용 | 5 / 4 / 1 / 1 |
| `loadAppLogin`: 비밀번호나 사용자의 퍼센트를 풀지 않기 / 앞뒤 공백을 떼지 않기 | 5, 1 / 3 |
| `migrate.ts`: 계정을 맞추지 않기 / 마이그레이션보다 먼저 맞추기 / 비밀번호까지 로그에 남기기 / 앱의 주소를 먼저 읽기 | 2 / 2 / 1 / 2 |

매니페스트는 `production-images.test.ts`로 11개를 쟀고 모두 실패한다: Job이 옛 비밀을 받기, 앱의 비밀 전체를 더하기, `APP_DATABASE_URL` 빼기, 다른 키를 읽기, 소유자의 주소를 앱의 주소로 읽기, 앱이 소유자의 비밀만 받거나 더 받기, ExternalSecret의 두 키와 대상 이름을 바꾸기, 로컬 클러스터의 앱이 소유자로 붙기.

렌더한 production overlay의 동기화 순서와 참조 검사로 4개를 쟀고 모두 실패한다: 새 ExternalSecret 빼기, 그 웨이브를 0으로 하기, Job이 가리키는 두 Secret의 이름을 하나씩 틀리기.

`check-workload-secrets.ts`로 렌더한 production overlay의 변이 7개를 쟀고 모두 실패한다: 앱에 소유자의 비밀을 받는 initContainer나 두 번째 컨테이너 더하기, overlay의 patch로 앱에 소유자의 비밀이나 Job에 앱의 비밀 전체 더하기, `base`에서 앱에 소유자의 비밀 더하기, Job이 옛 비밀을 받기, Job이 다른 키를 읽기. 앞의 넷은 리뷰가 찾은 살아남은 변이다. 참조 검사(T220)는 이 일곱을 모두 통과시킨다.

운영 이미지 검사로 6개, `terraform test`로 7개를 쟀다.

| 바꿈 | 결과 |
| --- | --- |
| 이미지: Job이 계정을 만들지 않기, 마이그레이션보다 먼저 만들기, 역할에 넣지 않기, Job에 앱의 주소를 주지 않기, 앱의 비밀에 소유자를 적기 | 잡힘(1단계나 2단계) |
| 이미지: 앱에 소유자 주소를 주기 | **살아남음.** 소유자로도 앱은 뜬다. 워크로드가 받는 비밀의 검사가 막는다 |
| Terraform: 앱이 소유자의 주소를, Job이 앱의 주소를, 둘을 서로 바꿔 쓰기, 비밀번호를 함께 쓰기, Job의 비밀에 JWT 키 더하기, `sslmode` 빼기 | 잡힘 |
| Terraform: External Secrets의 읽기 권한에서 새 비밀 빼기 | **살아남음.** 지금 CI는 이 정책을 보지 않는다. 배포에서는 웨이브 -1에서 멈추고 옛 앱이 그대로 돈다 |

### 샌 계정을 지우는 순서

로컬 PostgreSQL 16의 버리는 클러스터에서, 슈퍼유저가 아니고 `CREATEROLE`과 `pg_signal_backend`만 있는 소유자로 런북의 순서를 돌렸다. 샌 계정의 연결 하나를 열어 두고 시작했다.

| 한 일 | 결과 |
| --- | --- |
| `nologin` 뒤에 열린 연결이 자기 비밀번호를 바꾼다 | 바뀌지만 새로 붙지 못한다 |
| 열린 연결이 스스로 `login`을 켜거나 다른 앱 계정의 비밀번호를 바꾼다 | 거부된다 |
| 세션을 끝내고 지운 뒤 같은 이름으로 다시 만든다 | 샌 계정에 걸어 둔 설정이 남지 않는다 |
| 샌 계정이 라지 오브젝트나 기본 권한을 만들어 둔 채 `drop role` | 실패한다. `grant <샌 계정> to current_user`와 `drop owned by` 뒤에는 지워진다 |
| 다른 DB에도 만들어 두었다 | `drop role`이 그 DB의 이름을 대며 실패한다. 그 DB에서 `drop owned by`를 한 번 더 한다 |

## 한계

- 진짜 RDS, EKS, External Secrets, Argo CD와 로컬 kind에서는 돌리지 않았다. RDS 마스터가 역할을 만들 수 있다는 것은 AWS 문서로, 검증값을 그대로 저장한다는 것은 PostgreSQL 문서로만 확인했다. 런북의 절차 가운데 돌려 본 것은 위의 SQL뿐이다.
- 앱 계정은 여전히 모든 사용자의 행을 읽고 고칠 수 있다.
- 소유자는 RDS 마스터 그대로다. Job의 비밀이 새면 전과 같은 피해가 난다. Job은 배포 때만 돌고 외부 요청을 받지 않는다.
- 같은 네임스페이스에서 Secret을 읽을 수 있는 사람은 두 비밀을 모두 읽는다.
- 앱 계정의 비밀번호가 Terraform 상태에 새로 들어간다. 마스터 비밀번호와 JWT 키가 이미 있는 자리다.
- 이미 열린 연결은 비밀번호를 바꿔도 남는다. 앱의 계정이 새면 런북대로 계정을 지워야 한다.
- 런북은 표의 소유자 계정으로 운영 DB에 붙으라고 하지만(감사 기록 조회, 샌 계정 지우기) 붙는 명령은 저장소에 없다. 다음 후보다.
- Job 둘이 같은 순간에 새 계정을 만들면 하나가 실패하고 `backoffLimit`으로 다시 돈다.
- External Secrets의 읽기 권한에 새 비밀이 빠져도 지금 CI는 잡지 않는다. 배포에서는 웨이브 -1에서 멈춘다. 아키텍처가 `terraform test -json -verbose`의 계획에는 정책이 있는 것을 CI에서 확인했다(실행 51055151353). 검사는 다음 후보다.
- 되돌린 매니페스트의 Job이 앱 계정으로 도는 경우는 코드를 읽은 판단이다.

## 완료 기준

- [x] 운영 이미지로 Job이 계정을 만들고 앱이 그 계정으로 `/ready` 200을 낸다
- [x] 렌더한 production overlay에서 워크로드마다 비밀을 받는 자리 전체가 정해 둔 목록과 같다
- [x] `base`의 앱과 Job 컨테이너가 받는 `env`와 `envFrom` 전체, ExternalSecret의 이름과 키, 로컬 클러스터의 두 비밀이 고정된다
- [x] `terraform test`가 두 주소의 계정과 위치를 고정한다
- [x] `ensureAppLogin`이 만들기, 바꾸기, 넓은 계정 열 가지의 거절, 슈퍼유저가 아닌 소유자, 원문을 보내지 않는 것을 통과한다
- [x] `loadAppLogin`이 없거나 잘못된 주소를 값 없이 거절한다
- [x] BFF 전체 테스트가 skip 0으로 통과한다
- [x] 렌더한 production overlay의 검사(동기화 순서, 참조, 주석)가 통과한다
- [x] 변이를 실측한다(살아남은 것은 이유를 적는다)
- [x] 임시 커밋 되돌림(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: tooday(github.com/load28/tooday) 87회차 개선의 PR1, T253 "앱과 마이그레이션의 DB 계정을 나눈다"의 개발을 맡습니다. PR 하나를 열고 CI가 초록인 것을 확인한 뒤 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> - 시안은 기존 migrate.test.ts 테스트 2개가 실패합니다. 노트는 loadDatabaseUrl()을 먼저 부르면 맞는다고 하지만 고친 뒤 다시 돌리지는 않았으니 직접 확인합니다.
> - "개발에게 넘길 확인 사항" 전부. 테스트에서 테스트 서버의 실제 소유자 이름을 ensureAppLogin에 넘기지 않습니다.
> - 시안이 돌리지 않은 것: 렌더된 production overlay 검사, 속성 다섯을 하나씩 보는 변이, Terraform에서 두 주소를 바꾸는 변이. CI에서 잴 수 있는 것은 재고, 못 잰 것은 문서와 보고에 적습니다.
> - 문서 넷(database.md, db-migrations.md, deployment.md, incident-response.md)의 틀리게 되는 문장, 회전 절차, 되돌리기 순서. [중략]

> **Claude(개발)**: 설계에 동의합니다. 계정을 Job이 만들고, 앱이 읽는 키를 Job이 그대로 읽고, 넓은 계정이면 배포를 멈추는 구조를 그대로 구현합니다. 시안의 역할 비교는 역할을 준 계정이 둘이면 바른 계정도 거절하므로 고칩니다.

> **Claude(코디네이터, 리뷰와 아키텍처 대조 전달)**: #269 리뷰와 아키텍처 대조 결과를 전합니다. 계정을 나누는 코드에는 두 쪽 모두 필수 지적이 없습니다. [중략]
>
> 1. 유출 때의 회전 절차: 샌 계정으로 열린 세션이 자기 비밀번호를 다시 바꿀 수 있어, 지금 절차로는 공격자가 남고 앱이 막힙니다. [중략] 앱을 다른 계정으로 옮기고 샌 계정을 지우는 순서로 바꿉니다.
> 2. 문서는 두 워크로드의 환경 전체를 고정한다고 하지만 테스트는 기본 매니페스트의 컨테이너 하나씩만 봅니다. [중략] 배포되는 최종(렌더된) 매니페스트를 구조로 검사하는 쪽을 먼저 검토해 주세요.
> 3. external-secret.yaml의 새 주석 한 줄을 지웁니다.
> 4. "CI가 볼 수 없다"는 문장은 사실이 아닙니다. [중략] 문장만 고치고, 검사는 다음 후보로 둡니다. [중략]
>
> **Claude(개발)**: 필수 넷과 제안에 모두 동의합니다. 2번은 렌더한 매니페스트를 검사하는 쪽으로 합니다.

## 작업 로그

- 2026-12-22: 태스크를 만들고 시안을 바탕으로 구현, 테스트, 문서를 작성했다. 작업 환경에는 `node_modules`가 없어 CI에서 검증한다. 멤버십 행이 둘이 되는 경우는 로컬 PostgreSQL 16의 버리는 클러스터에서 확인했다. AWS, PostgreSQL, Argo CD, 쿠버네티스 문서의 문구는 직접 읽었다.
- 2026-12-22: CI 임시 커밋으로 전체 테스트, 운영 이미지, Terraform, 렌더 검사와 변이 58개를 재고 되돌렸다. 56개가 실패했고 살아남은 둘은 위 표에 이유를 적었다. 기존 `migrate.test.ts`의 문구 테스트 둘은 고치지 않고 통과한다.
- 2026-12-22: 리뷰와 아키텍처 대조를 반영했다. 유출 절차를 앱을 옮긴 뒤 샌 계정을 지우는 순서로 바꾸고, 렌더한 매니페스트의 비밀 검사와 admin option 조건을 더하고, 새 주석과 사실이 아닌 문장을 고쳤다. 변이 여덟을 더 재고(모두 실패) 되돌렸다. 처음부터 센 변이는 66개이고 64개가 실패했다.
