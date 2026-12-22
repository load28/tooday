# T257 — 소유자 계정이 필요한 운영 일을 정해 둔 명령으로 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

`docs/security/incident-response.md`는 감사 기록 조회와 샌 DB 계정 지우기를 "표의 소유자 계정으로 붙어" 하라고 적는다. 그런데 붙는 길이 저장소에 없다([T253](T253-separate-app-database-login.md)의 한계). 소유자의 비밀은 마이그레이션 Job만 받고 DB는 사설망에 있다. 사고가 난 자리에서 비밀을 콘솔에서 복사해 임시 Pod에 붙여 넣게 된다.

- 붙은 뒤에는 아무 SQL이나 된다. `<샌 계정>` 자리에 `tooday_app`을 넣으면 `drop owned by`가 앱의 권한을 모두 거두고, `0012`는 다시 돌지 않아 앱이 멈춘다.
- 런북의 순서는 세션을 먼저 끝내고 그 뒤에 `grant`한다. `CREATEROLE`만 있는 소유자로 돌리면 `permission denied to terminate process`다. 지금은 RDS 마스터가 `pg_signal_backend`를 가져 된다.
- 세션이 남은 채 `drop role`이 성공한다. 그 연결은 계속 열려 있다.

표준:

- NIST SP 800-53 Rev. 5 [AU-9(4)](https://csf.tools/reference/nist-sp-800-53/r5/au/au-9/au-9-4/): "Authorize access to management of audit logging functionality to only [특권 사용자나 역할의 일부]".
- [PostgreSQL 16 서버 신호 함수](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-ADMIN-SIGNAL): `pg_terminate_backend`는 부르는 역할이 그 백엔드의 역할의 멤버이거나 `pg_signal_backend`의 권한이 있으면 된다.

89회차 아키텍처 설계가 정했다. 같은 회차의 T256(Terraform 상태의 비밀)과 동시에 진행한다.

## 작업 내용

목적 하나: 운영에서 소유자 계정이 필요한 일 셋을 정해 둔 명령으로만 한다. SQL을 받지 않는다.

| 명령 | 하는 일 | 남기는 로그 |
| --- | --- | --- |
| `audit-events <USER_ID>` | 한 사용자의 감사 기록을 시간순으로 찍는다 | 행마다 `audit_event`, 끝에 `audit_events_read_by_operator` |
| `block-app-login <계정>` | 로그인을 막고 열린 세션을 끝낸다 | `app_login_blocked_by_operator` |
| `drop-app-login <계정>` | 막고, 세션을 끝내고, 그 계정의 것과 계정을 지운다 | `app_login_dropped_by_operator` |

1. `apps/bff/src/owner-command.ts`: 인자 검사와 명령 셋. 셋이 아니면 DB에 붙지 않고 `owner_command_usage`와 1로 끝난다. 실패하면 `owner_command_failed`와 1이다.
2. `platform/db/close-app-login.ts`: 막기는 `grant` → 한 `do` 블록에서 세션에 종료 신호를 보내고 곧바로 `nologin`(실패하면 최대 10번 다시) → 세션이 끝나기를 기다리기 → 남은 세션 확인이다. 지우기는 그 뒤에 `drop owned by` → `drop role`이다.
3. `deploy/k8s/operations/owner-command-job.yaml`: 한 번짜리 Job의 틀. 마이그레이션 Job과 같은 제한으로 돌고 같은 두 비밀만 받는다. overlay에 넣지 않는다.
4. `scripts/owner-command.ts`: 지금 배포된 이미지와 인자를 틀에 넣어 Job을 만들고, 끝나기를 기다려 로그를 보여 주고, Job의 결과로 끝난다.
5. `scripts/ci/check-workload-secrets.ts`: 렌더한 overlay와 함께 `deploy/k8s/operations`의 모든 파일도 본다.
6. `overlays/local`: 두 비밀의 이름에 해시를 붙이지 않는다. 운영은 이름이 고정이고 로컬만 달라서 로컬에서 이 명령을 돌릴 수 없었다.
7. `incident-response.md`의 절차, 이벤트 표, 조회 예와 `database.md`의 계정 표, `deployment.md`에서 소유자의 비밀을 받는 곳과 비밀 검사의 범위, 저장소 구성.

정한 것과 이유:

| 정할 것 | 고른 것 | 이유 |
| --- | --- | --- |
| 대상 계정 | `tooday_app_1`, `tooday_app_2`뿐(상수 `APP_LOGINS`) | 역할 `tooday_app`과 소유자는 인자 검사에서 떨어진다 |
| 앱이 쓰는 계정을 지울 때 | 앱의 비밀이 가리키는 계정이면 아무것도 하지 않고 거절한다 | 지워도 다음 Job이 샌 비밀번호 그대로 다시 만든다 |
| 급히 막기 | 이름이 다른 명령 `block-app-login`. 쓰는 계정도 막는다 | 런북이 이미 허용하던 일이다 |
| 트랜잭션 | 묶지 않는다 | `nologin`이 먼저 커밋되어야 새 연결이 막힌다. 로그인 막기 전에 실패하면 로그인이 열린 채 남고, 그 뒤에 실패하면 막힌 채 남는다. 어느 쪽이든 같은 명령을 다시 돌린다 |
| 도는 곳 | overlay 밖의 한 번짜리 Job | 소유자의 비밀은 명령이 도는 동안만 그 Pod에 있고, 결과가 로그 그룹에 남는다 |

기각한 대안:

- 앱 Pod에서 `kubectl exec`: 앱 Pod에는 소유자의 비밀이 없다. T253이 막은 것이다.
- overlay에 멈춰 둔 CronJob과 `kubectl create job --from`: 인자를 줄 수 없고 동기화 순서 검사(T218)의 단계 표를 넓혀야 한다.
- 정적 매니페스트만 두고 `kubectl apply`: 이미지 태그를 손으로 적어 배포된 것과 다른 이미지가 돌 수 있다.
- 늘 떠 있는 관리 Pod: 가장 센 비밀이 늘 열려 있다.
- 앱이 부르는 `security definer` 조회 함수: 앱이 감사 기록을 읽게 된다. T249가 막은 것이다.
- 돌린 사람의 이름을 인자로 받기: 확인할 수 없는 이름이 기록처럼 보인다. 확인된 이름은 쿠버네티스 감사 로그에 있다.

### 설계와 다른 점

- **남은 세션은 다시 조회해서 본다.** 시안은 `pg_terminate_backend`가 돌려준 값이 거짓이면 세션이 남은 것으로 봤다. PostgreSQL 16은 이미 끝난 pid에도 경고와 함께 거짓을 준다(로컬에서 확인했다). 그 사이 스스로 끝난 세션이 있으면 남은 세션이 없는데도 실패한다. 반대로 목록을 읽은 뒤에 나타난 세션은 놓친다.
- **실행기는 Job이 끝난 뒤에 로그를 읽는다.** 시안은 `kubectl logs --follow`를 먼저 불렀다. 컨테이너가 아직 뜨지 않았을 때 다시 시도하는 코드는 kubectl 1.36부터 있다(1.30~1.35와 1.36, 1.37의 `logs.go`를 읽었다). 그보다 옛 kubectl이면 명령은 돌고 있는데 실행기가 실패로 끝난다.
  Job은 끝이 정해지면 조건 `SuccessCriteriaMet`이나 `FailureTarget`을 먼저 붙인다([Job 문서](https://kubernetes.io/docs/concepts/workloads/controllers/job/#termination-of-job-pods)). 첫 조건을 기다려 그 종류를 읽으므로, 실패해도 바로 끝난다. 시안은 실패할 때마다 15초를 더 기다렸다. `kubectl wait`의 여러 조건은 "AND'ed to each other"라 둘 중 하나를 기다리는 데 쓰지 못한다([문서](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_wait/)).
  Pod가 뜨지 못하면 Job의 기한(5분)까지 기다린다. 시안은 2분 뒤에 포기했고, 그 뒤에 Job이 돌 수 있었다.
- **비밀 검사가 overlay 밖의 Job도 본다.** 설계는 `check-workload-secrets.ts`를 그대로 두었다. 그러면 `deploy/k8s/operations`에 파일을 더해 소유자의 비밀을 받아도 알리는 검사가 없다. 이제 이 폴더의 모든 파일을 보고, 소유자의 비밀 이름을 적은 매니페스트가 정해 둔 넷뿐인 것도 테스트한다. 정해 둔 목록은 렌더와 폴더가 따로 갖는다. 이 Job을 overlay에 넣으면 비밀 검사와 동기화 순서 검사(훅이 아닌 Job)가 모두 실패한다.
- 감사 기록을 읽은 사용자 id는 인자 검사에서 소문자로 바꾼다.
- **로그인 막기를 맨 앞에 두지 않는다(리뷰 R1).** 설계의 순서는 `nologin` → `grant` → 세션 끝내기였다. 샌 계정은 자기 비밀번호를 바꿀 수 있어서, 연결 하나가 그 변경을 커밋하지 않고 쥐고 있으면 `nologin`이 그 뒤에서 기다리다 `lock_timeout`(3초)으로 끝난다. 세션을 끊는 단계에는 가지도 못한다. 이제 끊는 신호와 `nologin`을 한 `do` 블록에 둔다. 아래 "막기를 방해하는 공격자"에 쟀다.
- 다시 시도하는 까닭: 로그인을 막는 것은 `pg_authid`의 행을 고치는 일이고 샌 계정도 같은 행을 고칠 수 있다. 신호와 `nologin` 사이에 새로 붙은 연결이 먼저 커밋하면 `tuple concurrently updated`로 끝난다. 막기 전에는 새로 붙는 것도 막을 수 없으니 이 경합은 순서로 없앨 수 없다. 이 오류의 코드 `XX000`은 내부 오류 전체의 코드라 골라내지 않고 모든 오류를 되풀이한다. 한 번의 시도는 트랜잭션 하나라 되풀이해도 결과가 같다.
- `endedSessions`는 신호를 보내기 전에 센다. 블록 뒤에 세면 이미 끊긴 세션이 빠진다.

## 확인한 것

CI 임시 커밋으로 재고 되돌렸다(실행 51087076923). BFF 전체 테스트는 1,243개 통과, skip 0이다.

### 로컬 kind에서 끝까지

`scripts/local-cluster.sh up`이 올린 클러스터(쿠버네티스 1.37.0, kubectl 1.37.4)와 운영 이미지로 돌렸다.

| 한 일 | 결과 |
| --- | --- |
| `audit-events <id>` | 두 행과 `count: 2`, 0으로 끝남, 5초 |
| `drop-app-login tooday_app` | `owner_command_usage`, 1, 3초 |
| `drop-app-login tooday_app_1`(앱이 쓰는 계정) | 거절, 1, 4초 |
| 앱의 비밀을 `tooday_app_2`로 바꾸고 Job과 재시작 뒤 `drop-app-login tooday_app_1` | 계정이 지워짐, 0. `/ready`는 200 |
| `block-app-login tooday_app_2`(앱이 쓰는 계정) | 세션 3개를 끝냄, 0. `/ready`는 503 |
| 노드를 모두 막고 Job의 기한을 20초로 줄여 `audit-events` | 기한에 Job이 실패하고 실행기가 1로 끝남, 40초. Pod가 지워져 로그는 없다 |

끝난 Job의 첫 조건은 성공이면 `SuccessCriteriaMet`, 실패면 `FailureTarget`이었다. 렌더한 production overlay에 이 Job을 넣어 보면 비밀 검사와 동기화 순서 검사가 모두 실패한다.

### 변이

BFF에서 24개를 하나씩 쟀고 23개를 잡았다(`owner-command.test.ts` 23개 기준).

| 바꿈 | 실패한 테스트 수 |
| --- | --- |
| 세션을 끝낸 뒤에 `grant` / `grant` 빼기 / `nologin` 빼기 / 세션을 끝내지 않기 | 2 / 2 / 3 / 5 |
| 모든 앱 계정의 세션 끝내기 / 남은 세션 무시 | 2 / 1 |
| `drop owned by` 빼기 / `drop role` 빼기 / 막지 않고 지우기만 | 1 / 2 / 3 |
| 앱이 쓰는 계정 검사 빼기 / 그 검사를 지운 뒤에 하기 | 1 / 1 |
| 대상에 `tooday_app` 더하기 / 아무 이름이나 받기 / 인자 수를 보지 않기 | 11 / 2 / 1 |
| `block`이 계정까지 지우기 / `drop`이 막기만 하기 | 2 / 2 |
| 사용자 조건 빼기 / 시간순 빼기 / 조회 기록 안 남기기 / id의 대소문자 그대로 | 2 / 2 / 2 / 1 |
| 소유자 대신 앱의 주소로 붙기 / 실패해도 0 / 인자가 틀려도 0 | 10 / 4 / 11 |
| 세션이 끝나기를 기다리지 않기(`pg_terminate_backend(pid)`) | **살아남음** |

살아남은 이유: 끝나는 시간이 짧아 바로 다시 조회해도 세션이 없다. 늦게 끝나면 남은 세션 확인이 실패시키므로 계정을 먼저 지우지는 않는다. 5초를 기다리는 것은 그 헛실패를 줄일 뿐이다.

실행기, Job의 틀, 비밀 검사는 로컬에서 27개를 쟀고 모두 잡았다.

| 자리 | 바꿈 |
| --- | --- |
| 실행기 | 이미지를 틀의 값 그대로, 인자를 넘기지 않기, 다른 컨테이너의 이미지, `kubectl` 실패 무시, Job 결과 무시, `FailureTarget`만 실패로 보기, 기다리기 전에 로그 읽기, 로그 빼기, 기한보다 짧게 기다리기, 다른 네임스페이스 |
| Job의 틀과 로컬 비밀 | 앱의 비밀 전체 더하기, 다시 돌기, 기한 빼기, 쓰기 가능한 파일 시스템, 고정 이름, 다른 명령, 로컬 비밀 이름에 해시 |
| 비밀 검사 | 운영 폴더를 보지 않기, 두 목록을 합치기, 하위 폴더를 보지 않기, 같은 이름의 마지막 것만 보기, 없는 워크로드 무시, 한쪽만 실패하면 통과, 폴더 인자가 없어도 통과, `generateName`을 이름으로 쓰지 않기, 새 파일이 소유자의 비밀을 받기 |
| CI | 실행기 테스트 단계 빼기 |

## 한계

- 진짜 RDS, EKS, Argo CD에서는 돌리지 않았다. 슈퍼유저가 아닌 소유자는 `CREATEROLE`만 있는 계정으로 확인했다. 쿠버네티스 감사 로그에 누가 돌렸는지 남는 모양은 문서로만 확인했다.
- `tooday` 네임스페이스에 Pod를 띄울 수 있는 사람은 이 명령 없이도 소유자의 비밀을 읽는다. 이 PR은 길을 정하고 실수를 막는다. 권한을 새로 막지는 않는다.
- 쿠버네티스 감사 로그가 켜져 있는 것은 EKS 모듈의 기본값이다. 우리 코드가 고정하지 않는다.
- 다른 DB에 그 계정의 것이 있으면 `drop role`이 실패한다. 이때 로그인은 막힌 채 남는다. 앱의 DB는 하나지만 서버에는 관리용 DB `postgres`도 있고, 기본 권한이면 앱의 계정이 거기에 붙을 수 있다. 그 DB에서 `drop owned by`를 하는 명령은 없다. 다음 후보다.
- 샌 계정이 DB의 연결 자리를 다 쓰면 소유자도 붙지 못해 명령이 시작되지 않는다(리뷰가 로컬에서 봤다). RDS가 관리자의 자리를 남기던 `rds.rds_superuser_reserved_connections`는 PostgreSQL 15까지만 있어([문서](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Parameters.html)) 16인 우리는 기댈 수 없다. 로그인 계정에 `connection limit`을 주는 것과 PostgreSQL 16의 `reserved_connections`가 다음 후보다.
- `drop-app-login`이 보는 것은 앱의 비밀이다. 비밀을 바꾼 뒤 재시작하기 전에는 떠 있는 Pod가 옛 계정으로 도는데도 거절하지 않는다. 런북이 순서를 정한다.
- 소유자의 비밀이 샜을 때는 이 명령으로 끝나지 않는다.
- 비밀 검사는 `deploy` 아래의 파일만 본다. 콘솔이나 손으로 만든 Pod는 보지 못한다.
- 이미지 검사(`check-production-images.ts`)는 이 명령을 돌리지 않는다. 명령의 파일이 저장소에 있는지만 테스트가 본다.
- 로컬 kind에서 비밀의 이름에 해시가 없어져, 로컬 비밀의 값을 고치면 마이그레이션 Job과 Pod를 직접 다시 돌려야 한다. 운영도 원래 그렇다.
- BFF 테스트는 테스트 서버에서 `tooday_app_1`과 `tooday_app_2`를 만들고 지운다. 같은 서버의 그 계정을 쓰던 것이 있으면 끊긴다.

## 완료 기준

- [x] 정해 둔 셋이 아닌 인자는 DB에 붙지 않고 1로 끝난다
- [x] `audit-events`는 그 사용자의 행만 시간순으로 찍고 표를 바꾸지 않는다. 앱의 계정으로는 실패한다
- [x] `drop-app-login`은 열린 연결을 끊고 계정을 지우며, 다른 계정의 연결과 역할의 권한은 그대로다. 슈퍼유저가 아닌 소유자로도 된다
- [x] 앱의 비밀이 가리키는 계정은 지우지 않고 아무것도 바꾸지 않는다
- [x] 끝나지 않는 세션이 있으면 계정을 지우지 않고 실패한다
- [x] `block-app-login` 뒤 `ensureAppLogin`이 계정을 다시 연다
- [x] Job의 틀 전체와 받는 비밀이 정해 둔 것과 같고, overlay 밖의 워크로드도 비밀 검사를 지난다
- [x] 실행기는 배포된 이미지를 쓰고 인자를 그대로 넘기며, `kubectl`의 어느 단계나 Job이 실패해도 1로 끝난다
- [x] 로컬 kind에서 운영 이미지로 세 명령을 끝까지 돌린다
- [x] 변이를 실측한다(살아남은 것은 이유를 적는다)
- [x] BFF 전체 테스트가 skip 0으로 통과한다. 임시 커밋을 되돌린다(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: tooday(github.com/load28/tooday) 89회차 개선의 PR2, T257 "소유자 계정이 필요한 운영 일을 정해 둔 명령으로 한다"의 개발을 맡습니다. PR 하나를 열고 CI가 초록인 것을 확인한 뒤 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> - "개발에게 넘길 확인 사항" 전부. 실행 스크립트(scripts/owner-command.ts)의 변이는 설계에서 재지 않았으니 여기서 잽니다.
> - 막기와 지우기의 순서(nologin → grant → 세션 끝내기 → 남은 세션 확인 → drop owned → drop role), 앱이 쓰는 계정은 지우기를 거절하는 것, tooday_app과 소유자가 인자 검사에서 떨어지는 것.
> - 저장소 전체의 비밀 검사(check-workload-secrets)와 동기화 순서 검사가 overlay 밖의 이 Job을 어떻게 보는지. 소유자 비밀을 받는 곳이 검사 밖에 생기지 않게 합니다.
> - 진짜 EKS와 RDS에서 확인하지 않았다는 것을 태스크 문서의 한계에 적습니다. [중략]

> **Claude(개발)**: 설계에 동의합니다. 명령 셋, 순서, 거절 조건, 한 번짜리 Job을 그대로 구현합니다. 남은 세션을 보는 방법, 실행기가 기다리는 방법, 비밀 검사의 범위는 근거를 적고 다르게 합니다.

## 작업 로그

- 2026-12-22: 태스크를 만들고 시안을 바탕으로 구현, 테스트, 문서를 작성했다. 작업 환경에는 `node_modules`가 없어 BFF 테스트와 타입 검사는 CI에서 한다. scripts의 테스트와 PostgreSQL 16의 SQL 순서는 로컬에서 돌렸다.
- 2026-12-22: CI 임시 커밋으로 kind 실행, BFF 변이 24개, 전체 테스트를 재고 되돌렸다. 살아남은 변이 하나는 위에 이유를 적었다. Biome 형식과 테스트의 타입 오류 하나를 고쳤다.
- 2026-12-22: 이 PR로 사실과 달라지는 `deployment.md`의 네 줄을 고쳤다. T256과 겹치는 파일이라 처음에는 남겼다가, 먼저 머지하는 이 PR에서 고치기로 했다.
- 2026-12-22: 리뷰와 아키텍처의 제안을 반영했다. 늦게 끝나는 세션을 기다리는 테스트, 만든 Job의 이름과 `kubectl`의 오류를 보여 주는 테스트, 숨은 파일까지 보는 비밀 검사의 테스트를 더했다. 런북에 로그가 없는 실패에서 볼 곳과 사용자별 조회의 스트림을 적었다. 명령을 돌리지 않던 테스트 하나를 지웠다.
