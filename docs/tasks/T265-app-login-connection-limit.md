# T265 — 앱 DB 계정마다 연결 한도를 건다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: 2026-12-23

## 배경

앱의 로그인 계정(`tooday_app_1`, `tooday_app_2`)에는 연결 한도가 없다(`apps/bff/src/platform/db/app-login.ts`). 샌 계정 하나가 연결을 모두 쥐면 소유자도 붙지 못해, 그 계정을 막는 `block-app-login`([T257](T257-owner-account-commands.md))이 실패한다. 대응 수단이 공격에 막힌다.

PostgreSQL은 계정마다 동시 연결 수를 제한한다. [CREATE ROLE](https://www.postgresql.org/docs/16/sql-createrole.html): "`CONNECTION LIMIT` … specifies how many concurrent connections the role can make. -1 (the default) means no limit."

91회차 아키텍처 설계가 정했다. 같은 회차의 T263(Redis 인증 거절), T262(흔들리는 DB 테스트)와 동시에 진행한다.

## 작업 내용

목적 하나: 앱 계정 하나나 둘이 연결을 가득 채워도 소유자가 붙을 자리가 남는다.

1. `app-login.ts`: 계정을 맞출 때 `connection limit 150`을 함께 건다. 앱이 지금 쓰지 않는 계정도 있으면 같은 한도로 맞춘다(`limitExistingAppLogins`).
2. `app-login-accounts.ts`: 계정 이름과 한도. 아무것도 import하지 않아 의존성을 설치하지 않는 CI job에서도 읽는다.
3. `migrate.ts`: `app_login_ready`에 `connectionLimit`과 서버의 `maxConnections`를 남긴다.
4. `scripts/ci/check-app-connection-limit.ts`: 렌더한 production overlay에서 (HPA 최대 + `maxSurge`) × 풀 크기가 한도 안인지 본다.
5. `scripts/ci/check-database-connection-capacity.ts`: `db_instance_class`의 기본값에서 두 계정이 한도를 채워도 자리가 남는지 본다.
6. `database.md`의 "연결 한도", `deployment.md`의 첫 배포 7번, 런북 1.2의 "DB에 붙지 못할 때".

기각한 대안:

- `reserved_connections`로 소유자의 몫만 남기기: 다른 앱 계정은 지키지 못해 회전이 막힌다. 재시작이 필요한 값이다.
- RDS Proxy: 연결을 모으는 장치다. 샌 계정이 DB에 바로 붙는 길은 그대로다.
- 한도를 환경 변수로 두기: Pod 수, 풀 크기, 한도가 세 곳에 따로 생긴다. 상수 하나와 CI 검사가 어긋남을 배포 전에 잡는다.
- `max_connections`를 파라미터 그룹에 고정하기: 인스턴스 메모리와 따로 움직여, 작은 인스턴스에서 메모리가 모자랄 수 있다. AWS는 값이 너무 크면 인스턴스가 [뜨지 않을 수 있다](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Parameters.html)고 적는다.

### 설계와 다른 점

설계의 방향과 한도 150에 동의한다. 둘을 더했다.

1. **쓰지 않는 계정에도 건다.** 설계는 Job이 지금 쓰는 계정에만 건다. T265 전에 만든 다른 계정은 다음 회전까지 한도가 없고, 나중에 한도를 낮춰도 옛 값이 남는다. 그러면 "두 계정 × 한도"라는 계산이 틀린다.
2. **인스턴스 크기도 CI가 본다.** 설계의 검사는 한도의 아래쪽(Pod와 풀)만 본다. 한도를 올리거나 인스턴스를 줄이면 소유자의 자리가 없어지는데 아무것도 실패하지 않는다.

## 확인한 것

### 한도 150의 근거

- **위쪽.** 2 × 150 + Job 1 + 운영 여유 10 = 311. `db.t4g.medium`의 `max_connections`를 약 400으로 보면 80%인 320 안이다. 한도는 154까지 올릴 수 있다.
- **약 400의 근거.** RDS 기본값은 [`LEAST({DBInstanceClassMemory/9531392}, 5000)`](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html)이다. 4GiB를 그대로 넣으면 450이지만, 이 메모리는 "memory reserved for the operating system and RDS management processes"를 뺀 값이다. 같은 식을 쓰는 Aurora PostgreSQL의 [표](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.setting-capacity.html)는 2GiB(1 ACU)에 189, 8GiB(4 ACU)에 823이다. 그 사이를 메모리로 나누면 4GiB는 400이고, 2GiB의 두 배로 낮게 잡아도 378이다. AWS 문서는 아니지만, RDS for PostgreSQL 17.10의 `db.t3.medium`(4GiB)에서 [잰 값](https://dev.classmethod.jp/articles/rds-postgresql-max-connections-instance-class/)은 402다. 계산과 맞는지 보려고 적은 것이고 근거로 쓰지 않는다.
- **예약 자리를 빼도 남는다.** `superuser_reserved_connections`의 기본값은 [3](https://www.postgresql.org/docs/16/runtime-config-connection.html)이다. RDS가 `rds_superuser` 몫으로 두던 자리의 기본값은 [2](https://aws.amazon.com/premiumsupport/knowledge-center/rds-postgresql-error-connection-slots/)이고, 16부터는 `reserved_connections`가 그 자리를 맡는다. 378에서 5와 300을 빼도 73이 남는다. RDS 자신의 연결 수는 문서에 없다.
- **아래쪽.** HPA 최대 10 + `maxSurge` 1, 풀 10이면 110이다. 끝나 가는 옛 Pod 넷까지 풀이 모두 차도 된다. 옛 Pod 열이 풀을 채운 채 겹치면(210) 넘는다. 그때는 새 연결만 거절되고 옛 Pod가 끝나면 풀린다.

RDS의 PostgreSQL 16에서 `rds_superuser`는 `pg_use_reserved_connections`를 [가진다](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Roles.View.html). 그래서 RDS의 소유자는 한도가 없어도 예약 자리 몇 개를 쓸 수 있을지 모른다. 그 수는 문서에 없고, 다른 앱 계정으로 옮기는 길은 여전히 막힌다.

### 로컬 PostgreSQL 16

`max_connections` 400, 예약 3 + 2, 소유자는 슈퍼유저가 아닌 계정.

| 한 일 | 결과 |
| --- | --- |
| 연결이 170개인 계정에 한도 150을 걸기 | 열린 170개는 그대로다. 149개로 줄 때까지 새 연결만 `too many connections for role` |
| 두 계정이 한도를 모두 채우기 | 150과 150에서 멈춘다. 소유자는 붙어 한 계정을 막고, 95개까지 더 연다 |

### 한도에 닿은 BFF

CI에서 앱 계정의 한도를 6으로 낮추고 켠 BFF에 요청을 보냈다(실행 51213677313).

| 볼 것 | 결과 |
| --- | --- |
| 풀에 연결이 남은 Pod에 로그인 요청 30개 | 24개는 처리되고 6개는 기다리지 않고 바로 500. 로그는 `trpc_internal_error`, `field_message`는 `too many connections for role "tooday_app_1"` |
| 계정의 자리를 다른 연결이 모두 쥔 동안 `/ready` | 503. 풀리면 다시 켜지 않아도 200 |
| 그동안 새로 뜨는 Pod | `process_fatal_error`에 같은 문구를 남기고 1로 끝난다 |

### 한도에 닿은 것이 우리 Pod인지 가르기

배포가 아니어도 정상으로 한도에 닿을 수 있다. 노드를 비우면 여러 Pod가 한꺼번에 끝나 가고, 노드가 갑자기 사라지면 서버가 그 세션을 약 60초 더 센다([T178](T178-detect-vanished-db-clients-on-server.md)). 그래서 런북은 막기 전에 Pod를 센다. Pod 하나가 10개까지만 여므로, 열넷 이하로 2분이 지났는데도 150이 차 있으면 우리 Pod가 연 것이 아니다. DB에 붙지 않고 판단할 수 있다. 사라진 노드의 Pod는 노드 객체가 지워지거나 강제로 지울 때까지 목록에 [남을 수 있어](https://kubernetes.io/docs/tasks/run-application/force-delete-stateful-set-pod/), 2분 뒤에는 `NotReady`인 노드의 Pod를 빼고 센다.

`pg_stat_activity`의 `client_addr`로도 가를 수 있다. 로컬 PostgreSQL 16에서 주소 둘로 붙어 쟀다.

| 보는 계정 | 결과 |
| --- | --- |
| `pg_monitor`가 있는 소유자(RDS의 `rds_superuser`가 [가진다](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.Roles.View.html)) | 주소마다 연결 수가 나온다 |
| `pg_monitor`가 없는 다른 계정 | 연결 수는 나오고 주소는 비어 있다 |
| 한도에 닿은 계정 자신 | 붙지 못한다 |

EKS의 Pod는 VPC 안으로 자기 IP를 [그대로 쓰므로](https://docs.aws.amazon.com/eks/latest/userguide/external-snat.html) 주소로 Pod를 찾을 수 있다. 런북에는 넣지 않았다. 운영에서 이것을 보는 정해 둔 명령이 없고, T257은 소유자로 SQL을 직접 치지 않기로 했다. 명령을 더하는 것은 따로 할 일이다.

### 변이

모두 바꾸지 않은 상태가 통과한 실행이다. 42개 가운데 41개를 잡았다. BFF 쪽은 CI 임시 커밋(실행 51213677313, 51214326044, 51216870969), 검사 스크립트 쪽은 로컬에서 쟀다.

| 바꿈 | 결과 |
| --- | --- |
| 걸기: 걸지 않기, 새 계정에만, -1로, 1 작게 | 잡힘 |
| 쓰지 않는 계정: 빼기, 한도가 없는 것만 맞추기, 첫 계정만 맞추기 | 잡힘. "한도가 없는 것만"은 처음에 살아남아 한도가 200이던 계정을 테스트에 더했다 |
| 쓰지 않는 계정: 막아 둔 로그인을 다시 열기, 한도가 이미 맞아도 다시 쓰기 | 잡힘. 둘 다 리뷰가 찾았다 |
| 로그: 한도 빼기, 서버 값 대신 한도 남기기 | 잡힘 |
| 상수: 한도를 109, 110, 140, 155로, 계정을 하나 더 | 잡힘 |
| 앱의 몫 검사: `maxSurge` 빼기, 풀 크기 빼기, 같을 때 실패, 이름을 보지 않기, 둘이면 첫째 쓰기, 실패해도 0으로 끝내기 | 잡힘 |
| 소유자의 자리 검사: 계정 수·Job·여유 빼기, 비율 1, 표의 값 둘, 모르는 인스턴스를 400으로 보기, 비교를 없애거나 뒤집기, 실패해도 0으로 끝내기 | 잡힘. 비교를 없앤 것은 처음에 살아남아 작은 인스턴스를 표와 테스트에 더했다 |
| 소유자의 자리 검사: 두 값이 같을 때 실패 | **살아남음** |
| CI 단계 넷을 하나씩 빼기 | 잡힘 |
| 저장소의 값: `maxReplicas` 15, `maxSurge` 6, 풀 14, `db_instance_class`를 `db.t4g.small`이나 표에 없는 것으로 | 검사가 1로 끝난다 |

살아남은 것은 지금 값에서 결과가 같다. 필요한 수(2 × 한도 + 11)는 홀수이고, `db.t4g.medium`의 320은 짝수라 둘이 같아지지 않는다.

## 한계

- **실제 RDS에서 재지 않았다.** `max_connections` 약 400은 계산한 값이다. 첫 배포에서 `app_login_ready`로 확인한다.
- **로그인을 마치지 않은 연결은 세지 않는다.** DB에 닿기만 하면 비밀번호 없이도 자리를 모두 쥘 수 있다. 이 PR 전에도 있던 길이고, 막는 곳은 DB로 가는 네트워크다. 런북이 문구로 가른다.
- **앱이 쓰는 계정이 샜으면 앱의 몫은 여전히 빼앗긴다.** `/ready`가 503이 되어 앱이 멈춘다. 소유자가 붙을 수 있으므로 그 계정을 막고 다른 계정으로 옮길 수 있다.
- 150개의 연결로 무거운 쿼리나 잠금을 거는 것은 막지 않는다.
- 한도는 [대략만 지켜진다](https://www.postgresql.org/docs/16/sql-createrole.html). 남은 자리 하나에 둘이 동시에 붙으면 둘 다 실패할 수 있다.
- CI는 tfvars나 `-var`로 바꾼 인스턴스와, 컨테이너의 `env`로 덮은 풀 크기를 보지 않는다.
- 쓰지 않는 계정의 한도를 처음 맞출 때, 그 계정이 샜고 자기 비밀번호 변경을 커밋하지 않은 채 쥐고 있으면 Job이 `lock timeout`으로 실패한다. 지금 쓰는 계정은 전부터 그랬다. 런북대로 그 계정을 지우고 다시 배포한다.

## 배포와 되돌리기

Job이 앱보다 먼저 돌고, 도는 옛 Pod의 연결은 끊기지 않는다. 되돌리면 옛 Job은 한도를 건드리지 않아 150이 남고, 앱에는 지장이 없다.

## 완료 기준

- [x] 새 계정, 한도가 없거나 다르던 계정, 앱이 쓰지 않는 계정이 모두 150이 되고, 계정은 자기 한도를 못 바꾼다
- [x] 막아 둔 계정은 Job 뒤에도 막혀 있고, 한도가 이미 맞는 계정은 건드리지 않는다
- [x] `app_login_ready`에 한도와 서버의 `max_connections`가 있다
- [x] Pod 최대 수, `maxSurge`, 풀 크기, 한도, 인스턴스 가운데 하나만 바꿔 식이 깨지면 CI가 실패하고, 지금 값은 통과한다
- [x] 변이를 실측하고 임시 커밋을 되돌린다(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 주간한도 90프로까지 진행해보자

> **사용자**: 덧붙임도 개선하자 브랸치 지우는것 빼고

> **Claude(코디네이터, 설계 전달)**: tooday(저장소 load28/tooday) 개선 회차 91의 개발 세션입니다. PR 하나, T265 "앱 DB 계정마다 연결 한도"를 맡습니다. PR을 열고 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> 1. 설계를 검토하고, 동의인지 이견인지 정합니다. 이견이 PR의 방향을 바꾸면 먼저 reply로 알립니다. 작은 이견은 구현하면서 보고에 적습니다. 특히 다음을 확인합니다.
>    - 한도 150의 근거: 저장소의 RDS 인스턴스 크기와 AWS 공식 문서의 max_connections 계산으로, 두 계정이 가득 차도 소유자 몫이 정말 남는지. RDS가 스스로 쓰는 예약 자리도 셉니다.
>    - 롤링 배포로 Pod가 잠시 늘어날 때와 HPA 최대일 때 앱의 정상 연결이 한도 안인지
>    - 이미 연결이 한도보다 많은 계정에 한도를 거는 경우의 동작
> 2. 최신 main에서 브랜치를 만들어 구현하고, 테스트와 문서(런북, docs/tasks의 태스크 문서와 index.md 행)를 저장소 규칙대로 씁니다. 인증을 끝내지 않은 연결은 한도에 세지 않는다는 한계와 오류 문구로 가르는 법을 런북에 적습니다. 런북은 사고 중에 읽는 글이니 짧게 씁니다.
> 3. 변이를 돌려 테스트가 절반만 고친 코드도 잡는지 봅니다. Pod 수, 풀 크기, 한도, 인스턴스 크기 가운데 하나만 바뀌어도 CI가 어긋남을 드러내는지 봅니다. 살아남은 변이는 이유와 함께 태스크 문서의 한계에 적습니다. [중략]

> **Claude(개발)**: 설계의 방향과 한도 150에 동의합니다. 쓰지 않는 계정에도 한도를 걸고, 인스턴스 크기를 보는 검사를 더합니다.

> **Claude(코디네이터, 리뷰와 아키텍처 대조 전달)**: #280(T265) 리뷰와 설계 대조 결과를 전합니다. 한도를 거는 코드와 150은 맞고, 설계와 달라진 두 점에는 아키텍처도 동의했습니다. [중략]
>
> - R1(필수, 아키텍처 제안과 같음): block-app-login으로 막아 둔 계정이 마이그레이션 Job 뒤에도 막혀 있는지 테스트로 고정합니다. 지금은 다시 열리는 변이가 살아남습니다.
> - R2(필수): 런북이 배포 중이 아닌데 한도에 닿으면 샌 것으로 보고 계정부터 막으라고 합니다. 노드를 비우거나 노드가 사라져도 닿을 수 있어, 곧 풀릴 일이 앱 전체 중단이 될 수 있습니다. 막기 전에 연결의 출처를 확인해 우리 Pod인지 가르는 순서로 고치는 방향을 권합니다. 실제로 가를 수 있는 근거(pg_stat_activity의 client_addr 등)를 로컬에서 확인해 주세요. 더 나은 방법이 있으면 근거와 함께 이견을 주세요.
> - S1(제안): 한도가 이미 맞는 계정은 건너뛴다는 조건도 테스트로 고정합니다.
> - S2(제안): db.t3.medium에서 잰 402를 근거에 더합니다. 블로그 값이므로, 넣는다면 AWS 문서가 아니라고 적고 계산의 근거로는 쓰지 않습니다. 빼도 됩니다.
> - S3(제안): 컨테이너 env로 덮은 풀 크기는 CI가 보지 못한다고 database.md에 적습니다. [중략]

> **Claude(개발)**: 다섯에 모두 동의합니다. R2는 `client_addr` 대신 Pod를 세어 가릅니다. DB에 붙지 않고 되고, 운영에서 주소를 보는 정해 둔 명령이 없기 때문입니다.

> **Claude(코디네이터, 재확인 전달)**: #280(T265) 재확인에서 R1, S1, S2, S3은 통과했고, Pod를 세는 방법과 2분도 맞다고 했습니다. 런북에 필수 하나가 남았습니다.
>
> R2-1(필수): Pod가 열다섯 이상이면 런북이 "끝나기를 기다린다"고만 하고 그다음이 없습니다. 사라진 노드의 Pod는 노드 객체가 지워지거나 강제로 지울 때까지 목록에 남을 수 있어(쿠버네티스 문서), 정말 샌 계정이 있어도 막는 단계로 가지 못할 수 있습니다. [중략]

> **Claude(개발)**: 동의합니다. 권하신 순서대로 고칩니다.

## 작업 로그

- 2026-12-23: AWS와 PostgreSQL 문서로 한도의 근거를 확인하고, 로컬 PostgreSQL 16과 CI에서 동작을 재고, 구현, 테스트, 문서를 작성했다. 작업 환경에는 `node_modules`가 없어 CI 임시 커밋으로 타입 검사, Biome, BFF 테스트와 변이를 재고 되돌렸다.
- 2026-12-23: 리뷰와 아키텍처 대조를 반영했다. 막아 둔 계정과 이미 맞는 계정을 테스트로 고정하고, 런북이 막기 전에 우리 Pod인지 가르게 고쳤다. 재확인에서 나온 대로, Pod가 열다섯 이상일 때도 다음 단계로 가게 했다.
