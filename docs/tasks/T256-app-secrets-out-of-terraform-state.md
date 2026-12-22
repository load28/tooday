# T256 — 앱의 비밀을 Terraform 상태에 남기지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

앱의 비밀 네 값(JWT 키, 이메일 해시 키, 앱의 DB 비밀번호, Redis 토큰)이 Terraform 상태에 원문으로 남는다. `deploy/terraform/secrets.tf`의 `random_password` 셋, `data-stores.tf`의 `random_password.redis`, 비밀의 `secret_string`이 모두 상태에 들어간다. `secrets.tf`의 첫 주석과 `backend.hcl.example`도 그렇게 적는다.

- 상태 버킷을 읽는 사람은 JWT 키로 아무 사용자의 액세스 토큰이나 만들 수 있다.
- 버킷은 버전을 남긴다. 회전하기 전의 값도 지난 버전에 있다.
- 89회차 설계가 가짜 AWS 서버로 쟀다(CI 실행 51078250965). 지금 모양으로 apply하면 만든 값이 모두 상태와 다음 계획 파일에 있었다.

### 공식 문서

- Terraform [쓰기 전용 인자](https://developer.hashicorp.com/terraform/language/manage-sensitive-data/write-only): "Write-only arguments let you securely pass temporary values to Terraform's managed resources during an operation without persisting those values to state or plan files." 1.11부터이고 우리 하한은 1.14다.
- 같은 문서의 AWS 예시는 만든 값을 비밀에 먼저 쓰고, 임시 자원으로 다시 읽어, 그 값을 RDS에 준다.
- [random 공급자 CHANGELOG](https://github.com/hashicorp/terraform-provider-random/blob/v3.9.1/CHANGELOG.md): 임시 자원 `random_password`는 3.7.0에서 나왔다.
- Secrets Manager [문제 해결](https://docs.aws.amazon.com/secretsmanager/latest/userguide/troubleshoot.html): "Secrets Manager uses a distributed computing model called eventual consistency. Any change that you make in Secrets Manager (or other AWS services) takes time to become visible from all possible endpoints."
- ElastiCache [AUTH 토큰 바꾸기](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html): "The ROTATE strategy adds an additional AUTH token to the server while retaining the previous token. The SET strategy updates the server to support just a single AUTH token."

### 두 곳에 가는 값

JWT 키, 이메일 해시 키, 앱의 DB 비밀번호는 비밀 `bff` 한 곳에만 간다(DB의 계정은 마이그레이션 Job이 이 비밀에 맞춘다, T253). Redis 토큰은 ElastiCache와 `bff`의 `REDIS_URL` 두 곳에 간다. `REDIS_URL`에는 Redis의 주소가 있어 Redis가 먼저 만들어진다.

임시 값은 apply마다 새로 만들어진다. 두 곳에 바로 주면, 그 사이에 apply가 끊겼을 때 서로 다른 값이 된다. `/ready`는 DB만 보므로 앱은 Ready로 보이고 Redis 인증만 실패한다. 설계의 실측(실행 51078250965, `bff` 앞에서 RDS가 실패하는 경우)에서도 바로 주면 어긋났고, 비밀에 쓰고 다시 읽으면 같았다.

## 작업 내용

목적 하나: 앱의 비밀 네 값을 Terraform 상태와 계획에 남기지 않는다.

1. `secrets.tf`: `random_password` 셋을 임시 자원으로, `secret_string`을 `secret_string_wo`와 `secret_string_wo_version = 1`로 바꾼다. 번호가 그대로면 Terraform이 값을 다시 쓰지 않으므로 `ignore_changes`는 지운다.
2. `data-stores.tf`: Redis 토큰을 비밀 `tooday/<환경>/redis-auth`에 먼저 쓰고, 쓴 버전을 다시 읽어 ElastiCache(`auth_token_wo`)와 `REDIS_URL`에 준다.
3. `variables.tf`: `redis_auth_token_version`(기본 1). 하나 올리는 것이 Redis 토큰의 회전이다.
4. `versions.tf`와 잠금 파일: random 공급자의 하한을 `~> 3.7`로. 잠근 버전(3.9.1)은 그대로다.
5. 테스트
   - `scripts/fake-aws.ts`(새): Secrets Manager와 ElastiCache의 API 가운데 공급자가 부르는 것만 답하고, 받은 값을 기억한다.
   - `deploy/terraform/tests/with-fake-aws/app_secrets.tftest.hcl`(새): 토큰을 쓰고 끊긴 apply, Redis까지 만들고 끊긴 apply, 끝까지 간 apply, 토큰 번호를 올린 apply를 차례로 돌린다. 기본 `terraform test`는 이 폴더를 읽지 않는다.
   - `scripts/ci/terraform-app-secrets.test.ts`(새): 진짜 aws 공급자를 가짜 서버에 붙여 위 파일을 돌리고, 서버가 받은 값과 상태를 비교한다. 쓰기 전용 값은 상태에서 `null`이고 임시 값은 `assert`에 쓸 수 없어, `terraform test`만으로는 무엇이 비밀에 쓰였는지 볼 수 없다.
   - `tests/chart_versions.tftest.hcl`: `mock_provider "aws"`는 임시 자원을 지원하지 않는다. 다른 세 파일처럼 진짜 공급자에 가짜 자격 증명을 준다.
   - `tests/database_secrets.tftest.hcl`: 보던 것(두 주소)을 새 테스트로 옮기고 지운다.
   - `test.yml`의 terraform job에 한 줄 단계.
6. 문서: `deployment.md`(상태에 남는 비밀, Redis 토큰 회전, 옮기는 순서), `incident-response.md` 1.2의 `REDIS_URL` 행. 옛 행은 Redis ACL에 사용자를 더하라고 했지만 우리 Redis는 AUTH 토큰을 쓰고 사용자가 없다.

| 안 | 판정 |
| --- | --- |
| **Redis 토큰을 자기 비밀에 먼저 쓰고 다시 읽어 두 곳에 준다** | **고름.** 공식 예시와 같은 모양이고, 끊겨도 같은 값으로 이어진다 |
| 임시 값을 두 곳에 바로 준다 | 끊기면 어긋나고, 어긋난 것을 알릴 신호가 없다 |
| `bff`에서 다시 읽는다 | `bff`가 Redis의 주소를 기다리므로 순환이다 |
| 주소를 ExternalSecret의 템플릿으로 합친다 | 앱과 Job이 읽는 키, overlay, T253의 검사까지 바뀐다 |
| 상태 버킷의 권한만 좁힌다 | 값이 그대로 남고 지난 버전에도 쌓인다 |
| ElastiCache RBAC나 IAM 인증 | 앱의 연결 방식까지 바뀐다. 다음 후보다 |

소유자의 비밀번호(`random_password.db`, `bff-migrate`), RDS, ExternalSecret, External Secrets의 권한, 앱, 비밀 `bff`의 이름과 키는 바꾸지 않는다. T255의 검사는 비밀 자원(`aws_secretsmanager_secret`)의 속성을 비교하고 이 PR은 그 자원을 바꾸지 않으므로 그대로다.

### 설계와 다른 점

- **다시 읽을 때 방금 쓴 버전을 지정한다(`version_id`).** 시안은 비밀의 지금 값(`AWSCURRENT`)을 읽었다. Secrets Manager는 위 문서처럼 바뀐 값이 늦게 보일 수 있고, 이때 옛 토큰을 읽으면 ElastiCache는 옛 토큰을 받고 번호만 올라간다. 버전을 지정하면 그 값이거나 오류다. 가짜 서버는 버전 없는 조회에 답하지 않아, 지정을 빼면 테스트가 실패한다.
- 실패했을 때 오류의 제목과 설명만 풀어서 찍는다. 시안은 JSON 줄을 그대로 찍었다.
- 끝나지 않는 `terraform test`는 4분 뒤 끝내고 마지막 진행 줄(어느 run인지)을 찍는다. 가짜 서버의 답이 설정과 어긋나면 공급자가 끝없이 기다린다. `SIGTERM`은 듣지 않아 `SIGKILL`로 끝낸다(실행 51086409338에서 60초 제한이 지나도 끝나지 않았다).
- 가짜 서버에서 `DescribeCacheClusters`와 `ListTagsForResource`를 뺐다. 오류로 답하게 해도 결과가 같았고, 공급자는 노드 그룹의 멤버가 답에 있을 때만 앞의 API를 부른다(6.75.0 `replication_group.go`).
- `redis_auth_token_version`에 검사를 두지 않는다. 소수(`1.5`)와 `null`은 공급자가 거절하고, 번호가 바뀌기만 하면 0이나 더 작은 수여도 새 토큰을 쓴다. 0은 재 봤고 회전이 된다.

### 리뷰와 아키텍처 대조로 바꾼 것

- **두 절차에 "새 토큰으로 Redis에 붙는지 확인한다"를 더했다(R1).** 확인하는 명령은 로컬 Redis 7.0.15에서 재 봤다. 맞는 토큰이면 `PONG`과 0, 틀린 토큰이면 `WRONGPASS`와 1이다. kind에서 `deployment.md`의 명령 그대로 떠 있는 BFF Pod로도 쟀다(실행 51094115661). 토큰 둘을 받는 Redis에서는 둘 다 `PONG`이고, 하나만 받게 하면 옛 토큰이 `WRONGPASS`다. ElastiCache와 TLS에서는 확인하지 못했다. 토큰은 표준 입력으로 넘겨 셸 기록과 쿠버네티스 감사 로그에 남지 않는다.
  Terraform 안에서 막지 않은 이유: 토큰은 Redis에서 다시 읽을 수 없고, 번호를 상태에 적는 것은 공급자다. 그래서 실제로 붙어 보는 것이 유일한 확인이다. `/ready`가 Redis를 보지 않는 것은 T065가 정한 의도라 바꾸지 않는다. 기동할 때 Redis가 인증을 거절하면 뜨지 않게 하는 일은 다음 후보다.
- **옮기는 순서에서 앱이 지금 쓰는 DB 계정의 비밀번호를 바꾸지 않는다(R2, 아키텍처 S1).** 쓰지 않는 `tooday_app_2`로 옮기고 `tooday_app_1`을 지운다. 앞판의 순서는 옛 Pod가 놀던 연결을 30초 뒤 닫고 나면 DB에 붙지 못했다.
- 되돌렸을 때 일어나는 일을 실측대로 고쳤다(R3).
- 필요한 권한에 `ListSecretVersionIds`를, 옛 값이 `AWSPREVIOUS`로 남는다는 것을 `deployment.md`에 적었다. 옮기기에서는 `bff`를 두 번 쓰므로 라벨이 남지 않는다. 그래서 먼저 버전의 id를 적어 둔다.

## 변이

CI 임시 커밋으로 하나씩 재고 되돌렸다(실행 51086409338, 51088121224, 줄인 가짜 서버로 다시 잰 51088599406, 리뷰 뒤 51093363064). 바꾸지 않은 상태가 같은 실행에서 5개 통과한 것을 먼저 확인했다. 표의 "실패"는 `scripts/ci/terraform-app-secrets.test.ts`의 5개 가운데 실패한 수다.

| 바꿈 | 결과 |
| --- | --- |
| Redis에 만든 값을 바로 주기, `REDIS_URL`에 만든 값을 바로 주기 | 실패(2, 1개) |
| 다시 읽을 때 `version_id` 빼기 | 실패(`terraform test`가 비밀을 읽지 못한다) |
| Redis의 번호를 1로 고정, `redis-auth`의 번호를 1로 고정, 뒤의 것에 더해 Redis는 변수를 바로 따르기 | 실패(2, 2, 1개) |
| `bff`의 번호가 토큰 번호를 따르기 | 실패(2개) |
| JWT 키, 이메일 키, 앱의 비밀번호, Redis 토큰을 하나씩 상태에 남는 `resource`로 | 모두 실패(1, 1, 1, 2개) |
| 이메일 키에 JWT 키, JWT 키를 16자로, Redis 토큰을 16자로 | 실패(1, 1, 2개) |
| 앱의 주소에 소유자 계정, 소유자 비밀번호, `sslmode=require`, `redis://` | 실패(1, 2, 2, 1개) |
| 소유자의 비밀에 앱 계정, `bff`에 키 하나 더, `bff`의 이름 바꾸기 | 실패(1, 2, 4개) |
| Redis를 토큰 없이 만들기 | 실패(3개) |
| 회전 방식을 `SET`으로(`auth_token_update_strategy`) | 실패(3개). 리뷰가 앞판에서 살아남은 것을 찾았다. 가짜 서버가 AWS처럼 전략에 따라 받는 토큰을 정하게 해 잡는다 |

- 제품 코드를 바꾼 변이 23개는 모두 실패했다. 살아남은 것은 없다.
- 실패가 읽히는지도 봤다. 가짜 서버가 모르는 API를 부르면 `api error InvalidAction: <API>`가 나오고, 끝나지 않으면 `"next_apply_stops_after_redis_is_created"... in progress`가 나온다.
- 재지 않은 것: `recovery_window_in_days`를 바꾸기, ElastiCache의 토큰이 아닌 설정. External Secrets에 `redis-auth`를 읽게 하는 것은 T255의 비교가 막는다.

## 한계

- **진짜 AWS에서는 돌리지 않았다.** 공급자는 진짜이고 AWS만 가짜다. ROTATE와 SET의 동작은 AWS 문서로 확인했다. SET이 이미 열린 연결을 끊는지는 문서에 없다.
- **이미 배포한 환경에 적용하면 네 값이 모두 새로 바뀐다.** 콘솔에서 회전한 값도 덮는다. 지금 배포한 환경은 없다. 그런 환경이 생겼으면 `deployment.md`의 "T256 전의 코드로 배포한 환경을 옮길 때"를 따른다.
- **apply가 Redis를 바꾸다 실패하면, 다시 apply해도 이어지지 않는다.** 공급자가 실패한 수정의 번호도 상태에 적는다(6.75.0 `resourceReplicationGroupUpdate`에 `d.Partial(true)`가 없다). 리뷰가 가짜 AWS에 실패를 넣어 쟀다(실행 51090976574). 회전에서는 `redis-auth`만 새 토큰이 되고, 옮기기에서는 Redis가 모르는 토큰이 `REDIS_URL`에 들어간다. 토큰은 Redis에서 읽을 수 없어 다음 계획도 모른다. 그래서 `deployment.md`의 두 절차가 새 토큰으로 붙어 본 뒤에만 다음으로 간다. 새 테스트의 "끊긴 apply"는 자원을 나눠 성공한 apply라 이 경우를 보지 않는다. 처음 만들 때는 실패한 Redis를 다시 만들므로 해당하지 않는다.
- **배포한 뒤에 이 PR을 되돌리면** `bff`는 그대로다. 옛 코드의 `ignore_changes`가 막는다(리뷰 실측, 같은 실행). Redis에는 `bff`에 없는 새 토큰이 하나 더해지고 그 값은 상태에 원문으로 남는다. 앱은 옛 토큰으로 계속 돈다. `redis-auth`는 지워지는데 복구 기간이 7일이라, 그 안에 다시 적용하면 같은 이름을 만들지 못할 것이다(재지 않은 판단이다).
- **소유자의 DB 비밀번호는 상태에 남는다**(`random_password.db`, `bff-migrate`, RDS의 `password`). 다음 PR이 같은 방식으로 한다.
- Redis 토큰의 사본이 하나 는다(`redis-auth`). 콘솔에서 `REDIS_URL`만 바꾸면 이 사본과 달라진다.
- Terraform이 쓴 `bff`의 첫 버전이 Secrets Manager에서 지워지면 다음 apply가 네 값을 새로 쓴다. 라벨이 없는 버전이 100개를 넘어야 생긴다. 전에는 상태의 옛 값으로 덮었다. 계획에 `bff`의 버전이 보이면 apply하지 않는다고 `deployment.md`에 적었다.
- 새 테스트는 상태만 본다. 계획 파일에 남지 않는 것은 설계의 실측(실행 51078250965)과 Terraform 문서로 확인했다.
- 가짜 서버는 바뀐 값을 바로 보여 준다. 늦게 보이는 경우를 흉내 내지 않고, 버전을 지정해 읽는지만 본다.
- terraform job이 약 1분 길어진다.

## 완료 기준

- [x] 가짜 AWS가 받은 `bff`는 정한 네 키이고, 두 주소의 계정과 위치, 네 값의 길이가 전과 같고 서로 다르다
- [x] 토큰을 쓴 직후나 Redis를 만든 직후에 끊긴 뒤에도 `REDIS_URL`의 토큰이 Redis가 받은 것과 같다
- [x] 토큰 번호를 올리면 `redis-auth`와 ElastiCache가 같은 새 값을 받고 `bff`는 다시 쓰지 않는다
- [x] 상태에 남는 비밀은 소유자의 비밀번호뿐이고, 테스트는 그 값이 보이는 것까지 확인한다
- [x] terraform fmt·validate·test, TFLint가 통과한다. 모듈 검사와 하한 검사는 PR의 CI에서 확인한다
- [x] 변이를 실측하고 임시 커밋을 되돌린다

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: tooday(github.com/load28/tooday) 89회차 개선의 PR1, T256 "앱의 비밀을 Terraform 상태에 남기지 않는다"의 개발을 맡습니다. PR 하나를 열고 CI가 초록인 것을 확인한 뒤 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> - "개발에게 넘길 확인 사항" 전부(단계의 자리와 제한 시간, 가짜 AWS 서버의 실패가 읽히는지, redis_auth_token_version 검사).
> - 변이는 기준이 통과한 실행에서만 유효합니다. 노트에 기준까지 실패해 무효가 된 실행 둘이 있습니다.
> - 이미 배포된 환경에 적용하면 네 값이 모두 새로 바뀐다는 것, 소유자 비밀번호는 상태에 남는다는 것, 진짜 AWS에서 확인하지 않았다는 것을 태스크 문서의 한계에 적습니다.
> - T255의 검사는 비밀 자원에서 값이 있는 속성 목록 전체를 비교하므로 함께 바뀌는지 봅니다. [중략]

> **Claude(개발)**: 설계에 동의합니다. Redis 토큰을 자기 비밀에 쓰고 다시 읽는 구조를 그대로 구현합니다. 다시 읽을 때는 방금 쓴 버전을 지정합니다. Secrets Manager는 바뀐 값이 늦게 보일 수 있다고 문서에 적혀 있습니다.

> **Claude(코디네이터, 리뷰와 아키텍처 대조 전달)**: #273 리뷰와 아키텍처 대조가 모두 왔습니다. [중략] Terraform 코드는 두 쪽 모두 그대로 두어도 된다고 봅니다.
>
> 리뷰 필수
> - R1: Redis 토큰 교체가 중간에 실패하면 다시 apply해도 이어지지 않고, Redis가 모르는 토큰이 REDIS_URL에 들어가도 /ready는 정상으로 보입니다. 새 토큰으로 실제로 붙어 본 뒤 다음 단계로 가는 절차를 문서에 넣습니다. [중략]
> - R2(아키텍처 S1과 같음): 옮기는 순서에서 앱이 지금 쓰는 DB 계정의 비밀번호를 바꾸지 않고, 쓰지 않는 tooday_app_2로 옮깁니다.
> - R3: "되돌리면 네 값이 다시 새로 쓰인다"는 틀렸습니다. 리뷰 실측으로는 bff는 그대로이고 Redis에만 토큰이 하나 더해집니다. 실제 동작대로 고칩니다.
>
> 제안
> - 리뷰: 회전 방식을 SET으로 바꾼 변이가 테스트를 통과하니 테스트로 고정합니다. 문서의 필요 권한에 ListSecretVersionIds를 넣습니다.
> - 아키텍처: 옮긴 뒤에도 옛 값이 AWSPREVIOUS로 남는다는 점을 문서에 적습니다. secrets.tf 첫 줄은 T257(#272)이 머지된 뒤 맞춥니다. [중략]

> **Claude(코디네이터, 아키텍처 의견 전달)**: #273 R1은 문서 절차로 확정합니다. [중략] 새 토큰으로 실제로 붙어 본 뒤 다음 단계로 넘어가는 절차를 넣고, 토큰이 기록에 남지 않게 넘기는 명령은 그 코멘트의 것을 확인해 씁니다. 그 명령은 로컬 Redis에서만 본 것이니 ElastiCache에서는 미확인이라고 적습니다.
> /ready가 Redis를 보지 않는 것은 T065가 정한 의도이니 바꾸지 않습니다. 기동할 때 Redis 인증 거절을 막는 일은 다음 후보로 두고 이 PR에는 넣지 않습니다. [중략]

> **Claude(개발)**: 여섯 모두 동의합니다. secrets.tf 첫 줄은 T257이 머지된 뒤 main을 받으면서 맞춥니다.

## 작업 로그

- 2026-12-22: 태스크 문서를 만들고 구현했다. 임시 커밋으로 fmt, TFLint, validate, `terraform test` 21개, scripts 타입 검사와 변이를 재고 되돌렸다.
- 2026-12-22: 리뷰와 아키텍처 대조를 반영했다. 두 절차를 고치고, 회전 방식을 테스트로 고정하고, 변이를 임시 커밋으로 재고 되돌렸다.
- 2026-12-23: T257이 먼저 머지되어 main을 받았다. `secrets.tf` 첫 주석에 소유자 운영 명령을 더하고, 옮기는 순서에서 옛 계정을 T257의 명령으로 지우게 했다.
