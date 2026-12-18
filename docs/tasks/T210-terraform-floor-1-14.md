# T210 — Terraform 하한 버전을 1.14로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

## 배경

T208(PR #222, `terraform test`)의 CI가 Terraform 1.10.5에서 테스트 뒤 정리(destroy) 단계에서 실패했다. 정리 계획이 루트 구성의
data source를 모두 다시 읽어(refresh) 가짜 자격 증명으로 AWS API를 부르기 때문이다.

소스로 확인한 차이(정리 단계의 `terraform.PlanOpts`):

- v1.10.5 `internal/backend/local/test.go` 647~651행: `Mode: plans.DestroyMode`, `SetVariables`, `Overrides`뿐이다.
  `SkipRefresh`·`Targets`가 없다.
- v1.13.5 `internal/moduletest/graph/node_state_cleanup.go` 133~138행: `Mode`, `SetVariables`, `Overrides`, `ExternalProviders`뿐이다.
- v1.14.0 같은 파일 179~187행(정리 destroy 계획): `SkipRefresh: true`가 있다(184행). 128~136행(같은 파일의 다른 정리 계획)에도
  `SkipRefresh: true`(133행)가 있다. v1.14.9는 133·185행으로 같다.
- T208 개발 실측: 스텁 구성에서 1.10.5~1.13.5는 정리 단계에서 실패, 1.14.9~1.17.3은 통과. T208 브랜치에서 CI만 1.14.9로 돌린 실험
  커밋에서 fmt·tflint·init·modules·validate·test·정리가 모두 통과했다(되돌림).
- 1.14 CHANGELOG에는 이 변경을 적은 줄이 없다. 근거는 위 소스다.

## 작업 내용

목적 하나: Terraform 하한 버전을 1.14로 올린다. `.tftest.hcl`은 넣지 않는다(T208 몫).

- `deploy/terraform/versions.tf`: `required_version = ">= 1.14"`.
- `.github/workflows/test.yml` `terraform` job:
  - `TERRAFORM_VERSION: 1.14.9`
  - `TERRAFORM_SHA256: 2e5cffc20a0b48a67a76268723bd5a10b8666f69b2aa4f04906e206726bedd63`. 공식
    `https://releases.hashicorp.com/terraform/1.14.9/terraform_1.14.9_SHA256SUMS`의 `terraform_1.14.9_linux_amd64.zip` 줄과 같다
    (2026-12-18 확인, 받은 zip의 `sha256sum -c` OK).
- `docs/operations/deployment.md` "AWS 첫 배포" 2단계: 운영자가 쓰는 Terraform도 1.14 이상이어야 한다는 한 줄.

### 하한 규칙: CI는 `required_version` 하한 줄의 마지막 패치

T201의 규칙을 그대로 둔다. 하한에서 통과해야 `>= 1.14` 선언이 거짓이 되지 않는다(T201 "버전" 절의 근거).

- releases 색인(`https://releases.hashicorp.com/terraform/index.json`, 2026-12-18) 기준 1.14 줄 정식 릴리스는 1.14.0~1.14.9이고
  마지막 패치는 1.14.9다. (줄마다 마지막 패치: 1.11.4, 1.12.2, 1.13.5, 1.14.9, 1.15.9, 1.16.7, 1.17.3.)
- 하한을 1.14로 두는 이유: 정리 단계의 `SkipRefresh`가 생긴 첫 줄이다(위 배경). 필요한 최소에서 멈추고 1.17로 올리지 않는다.
- Dependabot의 terraform 업데이터가 쓰는 Terraform: dependabot-core `terraform/Dockerfile` 6행 `ARG TERRAFORM_VERSION=1.17.2`.
  `>= 1.14`를 만족한다.

### 1.11~1.14 CHANGELOG 업그레이드 노트 판정

각 줄 브랜치의 `CHANGELOG.md`(`v1.11`·`v1.12`·`v1.13`·`v1.14`)를 읽었다.

- 1.11: "UPGRADE NOTES" 절이 없다. NEW FEATURES 66행 "S3 native state locking is now generally available. The `use_lockfile`
  argument enables users to adopt the S3-native mechanism for state locking. As part of this change, we've deprecated the
  DynamoDB-related arguments". `deploy/terraform/backend.hcl.example`은 이미 `use_lockfile = true`이고 `dynamodb_table`이 없다 → 변경 없음.
- 1.12 UPGRADE NOTES: "On Linux, Terraform now requires Linux kernel version 3.2 or later". CI(`ubuntu-latest`)의 커널은
  이보다 새롭다 → 변경 없음.
- 1.13 UPGRADE NOTES: "`terraform test`: External variables referenced within test files should now be accompanied by a `variable`
  definition block within the test file." 지금 저장소에 `.tftest.hcl`이 없다 → 영향 없음. T208이 테스트 파일을 넣을 때 따른다.
- 1.14 UPGRADE NOTES:
  - "The parallelism of Terraform operations within container runtimes may be reduced depending on the CPU bandwidth limit
    setting." 동시에 실행하는 작업 수에 관한 것이고 구성·lock과 관계없다 → 변경 없음.
  - "Building Terraform 1.14 requires macOS Monterey or later". 우리는 빌드하지 않고 공식 바이너리를 받는다 → 영향 없음.

### lock 파일: 바꾸지 않는다

lock은 provider 버전과 해시만 기록하고 Terraform 버전을 담지 않는다. 실측:

- provider 7개의 linux_amd64 zip을 `releases.hashicorp.com`에서 받아, 각 SHA256이 lock의 `zh:`와 같음을 확인했다(7개 모두 같음).
- lock의 `constraints`와 같은 `required_providers`만 둔 격리 구성에 lock을 복사하고, 1.14.9로
  `terraform init -backend=false -lockfile=readonly -input=false -plugin-dir=<미러>` → 성공, "Provider lock file not updated" 경고
  없음, `terraform validate` 성공, lock diff 없음.
- 같은 구성에서 readonly 없이 `terraform init` → provider 7개 모두 "Reusing previous version ... from the dependency lock file",
  lock diff 없음.
- 저장소 전체 구성의 init은 이 환경에서 `registry.terraform.io`가 막혀 있어(T201) PR CI의 readonly init으로 확인한다.
- `terraform fmt -check -recursive -diff deploy/terraform`은 1.14.9에서 통과한다.

### 기각한 대안

- 테스트 대상 S3 버킷을 자식 모듈로 빼서 `terraform test`가 모듈만 계획하게 하기: 테스트 도구의 한계 때문에 운영 `.tf` 구조와
  상태 주소(`moved` 블록)를 바꾼다.
- 루트의 data source·모듈을 모두 `override_data`·`override_module`로 덮기: 루트에 data source나 모듈이 늘 때마다 예외 목록이 는다.

## 완료 기준

- [x] 로컬: 1.14.9 zip `sha256sum -c` OK, `terraform fmt -check -recursive -diff` 통과
- [x] 로컬: 격리 구성에서 1.14.9 readonly init·validate 통과, lock diff 없음
- [x] CI: `terraform` job 초록(1.14.9로 fmt·tflint·init·modules·validate)
- [x] CI 변이 3개가 기대한 단계에서 실패하고 revert 커밋으로 되돌린다
  - M1 `TERRAFORM_SHA256` 한 글자 변조 → 설치 실패
  - M2 `required_version = ">= 1.15"` → init 실패(CI 1.14.9가 하한 줄보다 낮음)
  - M3 CI `TERRAFORM_VERSION` 1.13.5(+그 sha256) → init 실패(CI가 하한 줄보다 낮음)
- [x] lock 파일은 diff에 없다

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-18: 소스(v1.10.5·v1.13.5·v1.14.0·v1.14.9)로 정리 단계 `SkipRefresh` 차이를 확인했다. releases 색인과 SHA256SUMS로
  1.14.9와 sha256을 확인했다. 1.11~1.14 CHANGELOG 업그레이드 노트를 판정했다. 1.14.9로 fmt 통과, 격리 구성 readonly init·validate
  통과, lock 변경 없음을 확인했다.
- 2026-12-18: PR #223 CI. 변이 커밋을 하나씩 올려 `terraform` job이 끝난 뒤 revert 커밋으로 되돌렸다.
  - 정상(ab8ec04): `Terraform v1.14.9`, 모든 단계 성공. init은 provider 7개 모두 "Reusing previous version ... from the dependency
    lock file"이고 "Provider lock file not updated" 경고가 없다. 나머지 job도 모두 초록.
    https://github.com/load28/tooday/actions/runs/50280397819/job/155084934156
  - M1 `TERRAFORM_SHA256` 끝 글자 변조 → 설치 실패 "terraform.zip: FAILED", 뒤 단계 건너뜀.
    https://github.com/load28/tooday/actions/runs/50281079152/job/155087288010
  - M2 `required_version = ">= 1.15"`(CI 1.14.9) → init 실패 "Unsupported Terraform Core version", fmt·tflint는 통과.
    https://github.com/load28/tooday/actions/runs/50281152889/job/155087696060
  - M3 CI `TERRAFORM_VERSION: 1.13.5`(공식 SHA256SUMS의 linux_amd64 값 `0dbe3fcc…1fd9a`) → 설치 성공(`Terraform v1.13.5`) 뒤 init 실패
    "Unsupported Terraform Core version ... This configuration does not support Terraform version 1.13.5".
    https://github.com/load28/tooday/actions/runs/50281348331/job/155088353174
  - M2(하한만 올림)·M3(CI만 내림)는 둘 다 CI 버전이 하한보다 낮아지는 쪽이라 init이 막는다. 반대로 CI만 하한 줄보다 높은 줄로
    올리는 변경(예: 하한 1.14 그대로 CI 1.17.3)은 init이 막지 못한다. 그 쪽은 T201과 이 문서의 규칙으로 지킨다(T201과 같은 한계).
  - 변이·revert 커밋은 squash 머지로 사라진다. 마지막 revert 뒤 main 대비 diff는 `test.yml` 두 줄, `versions.tf` 한 줄, `deployment.md`
    한 줄, 이 문서, 인덱스 행뿐이다.
