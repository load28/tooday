# T208 — ALB 액세스 로그 버킷 정책과 수명 규칙의 의미를 terraform test로 고정한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-19

## 배경

T207이 ALB 액세스 로그 버킷 정책(`deploy/terraform/alb-access-logs.tf`)에 거부 문장 둘을 더했다. CI Terraform job은
fmt·tflint·init·validate만 돈다. 이 단계들은 문법과 타입만 보므로, 거부 행동 하나를 빼거나 `Deny`를 `Allow`로 바꿔도 통과한다.
PR #219 리뷰가 고른 변이 5개(거부 행동 하나 빼기, `BoolIfExists`를 `Bool`로, 조건 값 뒤집기, 리소스 좁히기, `Allow`로 바꾸기)가 모두
CI를 통과했다. T207 문서 "한계"가 이 빈칸을 다음 회차 후보로 넘겼다.

- 65회차 아키텍처 노트 "T208" 절이 설계다. 운영 `.tf`는 바꾸지 않는다.

## 작업 내용

- 새 `deploy/terraform/tests/alb_access_logs.tftest.hcl`. 기본 테스트 폴더다(`terraform test -help`: "-test-directory=path	Set the
  Terraform test directory, defaults to "tests".").
- `.github/workflows/test.yml` terraform job: Validate 뒤에 `terraform test` 단계(init 결과를 그대로 쓴다). job 이름은 그대로 둔다.
  이 환경에서 브랜치 보호의 필수 검사 이름을 읽을 수 없어(API 403) 이름을 바꾸면 필수 검사가 끊길 수 있고, T206도 같은 job에 단계를
  더하며 이름을 두었다.
- `docs/operations/deployment.md` "ALB 액세스 로그" 절에 한 줄.

### 실제 provider + 가짜 키 + override + target

| run | 명령 | target | 고정하는 것 |
| --- | --- | --- | --- |
| `bucket_policy_is_exactly_the_four_statements` | apply | 버킷 정책, 정책 문서 | 정책이 이 버킷에 붙음, 붙는 문서가 `aws_iam_policy_document.alb_access_logs`, `Version`, 네 문장 전체 |
| `lifecycle_expires_every_object_after_92_days` | plan | 수명 규칙 | 규칙 하나, id·상태, 버킷 전체 필터, 92일 만료, 다른 동작 없음 |
| `retention_below_92_days_is_rejected` | plan | 수명 규칙 | 91일 거부 |
| `retention_in_fractional_days_is_rejected` | plan | 수명 규칙 | 92.5일 거부 |

- **mock provider를 쓰지 않는 이유.** Terraform v1.14 문서 "Tests - Mocks"(web-unified-docs
  `content/terraform/v1.14.x/docs/language/tests/mocking.mdx` 102행): "Mocked providers only generate data for computed attributes."
  정책 문서의 `json`은 계산 속성이라 가짜 문자열이 된다. 아키텍처 실측: plan이면 "known after apply"라 단언할 수 없고, apply면
  `aws_s3_bucket_policy` 검증이 `Error: "policy" contains an invalid JSON`으로 실패한다.
- **실제 provider는 정책 문서를 AWS 호출 없이 만든다.** terraform-provider-aws v6.75.0
  `internal/service/iam/policy_document_data_source.go` 172행 `func dataSourcePolicyDocumentRead(ctx context.Context, d
  *schema.ResourceData, meta any)` — 파일 안에서 `meta`(AWS 클라이언트)는 이 시그니처에만 나온다.
- **가짜 키.** 테스트 파일의 `provider "aws"`가 루트의 같은 provider를 대신한다(같은 문서 묶음 `tests/index.mdx` 279행: "You can set or
  override the required providers within the main configuration from your testing files by using `provider` and `providers` blocks
  and attributes."). 키는 `test`, 세 skip은 provider 문서(`website/docs/index.html.markdown` v6.75.0) 430행
  `skip_credentials_validation` "This can be useful for testing ...", 431행 `skip_metadata_api_check`, 433행
  `skip_requesting_account_id`(둘 다 "Useful for AWS API implementations that do not have ..."). 키가 가짜라 AWS 호출이 하나라도
  있으면 인증 실패로 테스트가 깨진다. 따라서 테스트가 통과하면 AWS를 부르지 않았다.
- **override.** `mocking.mdx` 184행 "Overrides can be used with both real and mocked providers and will provide the computed values
  instead of the underlying provider.", 178행 `override_resource` "Terraform does not call the underlying provider."
  `data.aws_caller_identity.current`(계정), `aws_s3_bucket.alb_access_logs`(`arn`·`id`), `aws_s3_bucket_policy.alb_access_logs`(값 없음 —
  `policy`·`bucket`은 설정 값이라 그대로 남는다).
- **run 1이 apply인 이유.** 버킷 `arn`은 계산 속성이라 plan에서는 정책 `json`이 여전히 unknown이다. plan 단계에서 override를 쓰는
  `override_during = plan`은 Terraform v1.11.0부터 있다(CHANGELOG v1.11.0 17행: "Set `override_during = plan` in the test configuration
  to use the overridden values during the plan phase. The default value is `override_during = apply`."). CI는 v1.14.9라 쓸 수 있지만
  쓰지 않는다. 정책 문서가 생성 예정인 버킷의 `arn`에 의존해 Terraform이 data source 읽기를 apply로 미루므로, `override_during = plan`을
  줘도 plan에서 정책 run이 "Unknown condition value"로 실패했다(65회차 스텁 실측, Terraform 1.11.4·1.17.3).
- **target.** `tests/index.mdx` 111행 `plan_options.target` "An optional attribute containing a list of resource addresses referencing
  resources within the configuration under test." 루트 모듈의 다른 data source(가용 영역, EKS·VPC 모듈)는 가짜 키로 AWS를 부르므로
  모든 run이 target으로 그래프를 ALB 로그 버킷 쪽만 남긴다. run 1의 target에는 정책 문서도 직접 넣는다. 단언이 정책 문서를 읽는데,
  버킷 정책이 다른 문서를 붙이게 바뀌면(변이 W1) 정책 문서가 그래프에서 빠지고 Terraform v1.10.5가
  `panic: no expansion has been registered for data.aws_iam_policy_document.alb_access_logs`로 멈췄다(65회차 스텁 실측). 단언이 읽는
  대상을 target에 넣어 그 경우도 단언 실패로 끝나게 했다. v1.14.9 CI에서 W1은 panic 없이 정책 run의 단언 실패로 끝난다(아래 변이 실측).
- **정규화.** provider는 행동·리소스가 하나면 문자열, 여럿이면 배열로 내고 순서도 설정과 다르다(아키텍처 실측
  `["s3:DeleteObjectVersion","s3:DeleteObject"]`). 그래서 `Action`·`Resource`만 집합으로 바꾸고 문장을 `Sid`로 묶어 네 문장 전체를
  비교한다. 문장 하나 더하기·빼기, 키 더하기(`NotPrincipal` 등)도 실패한다.
- **수명 규칙은 필드마다 단언한다.** 실제 provider plan에서 규칙 전체가 알려진 값이다. 문자열 전체 비교는 provider가 규칙에 속성을
  더하면 의미 변화 없이 깨지므로, 지금 스키마(`terraform providers schema -json`, aws 6.75.0: 규칙 속성 `id`·`prefix`·`status`, 블록
  `abort_incomplete_multipart_upload`·`expiration`·`filter`·`noncurrent_version_expiration`·`noncurrent_version_transition`·
  `transition`)의 모든 속성과 블록을 이름으로 단언한다.
- **사용 중단된 `rule.prefix`도 단언한다.** 스키마에서 `"deprecated": true`라 테스트가 "Deprecated attribute" 경고를 낸다. 그래도
  `filter {}`를 둔 채 `prefix = "AWSLogs/"`를 더하면 plan이 통과했다(변이 L10) — 적용 범위를 좁히는 설정이 문법상 들어오므로 둔다.
- **변수 검증 run도 수명 규칙을 target으로 한다.** target이 수명 규칙에서 변수로 이어지는 참조를 따라가 변수가 그래프에 남고, 검증이
  돈다. 반대로 수명 규칙이 변수를 읽지 않게 바뀌면(변이 L1·L5) 91일 run도 "expected failure"를 받지 못해 함께 실패한다.
- **Terraform 1.14 이상이 필요하다.** run이 끝나면 `terraform test`가 만든 상태를 지우는 정리 단계가 돈다. 1.10.5~1.13.5는 이 단계에서
  target 없이 data source를 다시 읽어, 가짜 키로 가용 영역·EKS 모듈의 AWS 호출이 인증 실패해 run 4개가 통과해도 job이 실패했다
  (65회차 CI·스텁 실측). 1.14.0부터 정리 단계가 다시 읽지 않는다(`SkipRefresh: true`). 하한 1.14와 CI 1.14.9는 T210이 올렸다.
- **Terraform 1.13 업그레이드 노트는 해당 없다.** v1.13.5 CHANGELOG 100행 "External variables referenced within test files should now be
  accompanied by a `variable` definition block within the test file."는 테스트 파일이 외부 변수를 읽을 때의 이야기다. 이 테스트는 값을
  파일 수준·run의 `variables` 블록에서 주고, `expect_failures`의 `var.alb_access_log_retention_days`는 검사 대상인 루트 모듈 변수이며,
  CI는 `-var`·tfvars 없이 `terraform test`만 돈다. 그래서 `variable` 블록을 두지 않는다.

### 기각한 대안

- 정책을 `jsonencode`로 바꿔 provider 렌더링을 피하기, 버킷 ARN을 문자열로 조립해 plan만으로 보기: 운영 코드를 테스트에 맞춰 바꾸고,
  provider가 주는 값을 다시 만든다.
- 버킷을 로컬 자식 모듈로 빼서 모듈 단위로 테스트: 경계는 깨끗하지만 `moved` 블록·출력 변경이라는 목적이 하나 더 생긴다. ALB 로그 밖
  대상이 늘어 target이 엉키면 다시 본다.
- `override_during = plan`으로 run 1을 plan만으로 바꾸기: CI가 1.14.9라 쓸 수 있지만, 위 "run 1이 apply인 이유"의 실측대로 정책
  문서 읽기가 apply로 미뤄져 plan에서는 정책을 볼 수 없다. 전제가 틀려 뺐다.

### 변이 실측

CI terraform job(Terraform 1.14.9, aws provider 6.75.0 lock 버전, 루트 모듈)에서 변이 25개를 하나씩 적용해 `terraform test`를 돌렸다.
임시 커밋 `cc78411`이 Test 단계 뒤에 변이 단계를 더했고, 실행
[run 50421261248 / job 155571959656](https://github.com/load28/tooday/actions/runs/50421261248/job/155571959656)에서 25개가 모두 실패했다
(panic 0건, 실행 뒤 `git diff` 비어 있음). 같은 job의 변이 전 `terraform test`는 4 passed이고 정리 단계까지 통과했다. 임시 커밋은
`34cccc8`로 되돌렸다. 65회차에는 같은 25개를 스텁(Terraform 1.10.5)에서 돌렸다.

| 변이 | 실패한 run |
| --- | --- |
| P1a·P1b 거부 행동 하나 빼기(`DeleteObjectVersion` / `DeleteObject`) | 정책 |
| P2 `BoolIfExists`→`Bool`, P3 조건 값 `false`→`true` | 정책 |
| P4 삭제 거부 리소스를 `AWSLogs/*`로 좁히기, P5a 삭제 거부 `Deny`→`Allow`, P5b 쓰기 거부 `effect` 줄 삭제(기본 `Allow`) | 정책 |
| P6 `aws:SecureTransport` 조건 삭제, P7 ELB 서비스 주체 바꾸기, P8 `version = "2008-10-17"`, P9 쓰기 거부 문장 통째로 삭제 | 정책 |
| W1 버킷 정책이 다른 문서를 붙임 | 정책 |
| L1 만료 일수 90 고정, L5 일수 대신 날짜 만료 | 수명 규칙, 91일 |
| L2 `Disabled`, L3 `filter { prefix = "AWSLogs/" }`, L4 이전 버전 만료 추가, L6 전환 추가, L7 미완료 업로드 중단 추가, L8 크기 필터, L9 규칙 id, L10 `rule.prefix` 추가, V3 기본값 100 | 수명 규칙 |
| V1 검증 하한 90 | 91일 |
| V2 정수 검사 빼기 | 92.5일(변수 검증이 없어 "Missing expected failure". 같은 run에 "Value 92.5 is not an integer"도 함께 나지만 로그 제목이 "Configuration Read Error"라 어디서 났는지는 확정하지 않는다) |

PR #219 합격 기준 5개(P1·P2·P3·P4·P5)가 모두 실패한다.

### 한계

- provider가 만든 JSON을 보지만, AWS가 그 정책을 실제로 어떻게 평가하는지는 보지 않는다(IAM 정책 시뮬레이터 등은 계정이 필요하다).
- target 밖의 리소스는 보지 않는다. 같은 파일의 퍼블릭 접근 차단·SSE-S3 암호화도 이 테스트 범위 밖이다.
- 수명 규칙이 붙는 버킷(`bucket`)은 단언하지 않는다. 수명 규칙 run은 plan이라 버킷 `id`가 unknown이다.
- 루트의 `provider "aws"`는 테스트 파일의 provider로 바뀌므로 `default_tags`는 테스트에 없다. 정책·수명 규칙 단언과는 관계없다.
- target을 쓰면 Terraform이 "Resource targeting is in effect" 경고를 낸다. 공식 run 속성으로 범위를 좁힌 결과라 예상한 출력이다.

## 완료 기준

- [x] `terraform test`가 CI terraform job(1.14.9)에서 정리 단계까지 통과(루트 모듈, 가짜 키)
- [x] CI에서 변이 25개가 모두 실패(PR #219 합격 기준 P1~P5 포함)
- [x] 운영 `.tf` 변경 없음
- [x] `docs/operations/deployment.md` "ALB 액세스 로그" 절 갱신

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-18: 아키텍처 설계(65회차 PR 1). 개발이 설계에 동의했다.
- 2026-12-18: 구현. 설계와 다른 점 두 가지: run 1 target에 정책 문서를 더했다(W1이 단언 실패 대신 Terraform panic으로 끝나던 것),
  수명 규칙의 사용 중단 속성 `rule.prefix`를 단언에 남기고 변이 L10으로 근거를 실측했다. provider 문서 431·433행은 "useful for
  testing"이 아니라 "Useful for AWS API implementations ..."라 인용을 고쳤다. 스텁에서 `terraform fmt -check -recursive`·
  `terraform test`(4 passed) 통과, 변이 25개 모두 실패.
- 2026-12-18: CI(1.10.5)에서 run 4개는 통과했으나 정리 단계가 가짜 키로 AWS를 불러 실패. Terraform 하한 올리기를 T210으로 나누고 이
  PR은 66회차로 넘겼다.
- 2026-12-19: 66회차. main(T210, CI 1.14.9)을 머지 커밋으로 받았다. 태스크 문서의 버전 문장(mocking 인용, `override_during`, W1,
  기각 대안)을 1.14.9 기준 사실로 고치고, 정리 단계와 1.13 업그레이드 노트를 적었다. 변이 25개를 CI 1.14.9 루트 모듈에서 다시 돌려
  모두 실패를 확인했다(위 "변이 실측").
