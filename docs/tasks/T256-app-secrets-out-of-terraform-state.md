# T256 — 앱의 비밀을 Terraform 상태에 남기지 않는다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: -

## 배경

앱의 비밀 네 값(JWT 키, 이메일 해시 키, 앱의 DB 비밀번호, Redis 토큰)이 Terraform 상태에 원문으로 남는다. `deploy/terraform/secrets.tf`의 `random_password` 셋, `data-stores.tf`의 `random_password.redis`, 비밀의 `secret_string`이 모두 상태에 들어간다. `secrets.tf`의 첫 주석과 `backend.hcl.example`도 그렇게 적는다.

- 상태 버킷을 읽는 사람은 JWT 키로 아무 사용자의 액세스 토큰이나 만들 수 있다.
- 버킷은 버전을 남긴다. 회전하기 전의 값도 지난 버전에 있다.
- 88회차 설계가 가짜 AWS 서버로 쟀다(CI 실행 51078250965). 지금 모양으로 apply하면 만든 값이 모두 상태와 다음 계획 파일에 있었다.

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
- 실패했을 때 오류의 제목과 설명만 풀어서 찍는다. 시안은 JSON 줄을 그대로 찍었다. 끝나지 않는 `terraform test`는 4분 뒤 끝내고, 무엇을 기다렸는지 찍는다.

