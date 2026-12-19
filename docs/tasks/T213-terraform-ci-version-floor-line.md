# T213 — CI Terraform 버전이 required_version 하한과 같은 줄인지 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: 2026-12-19

## 배경

T210은 `deploy/terraform/versions.tf`의 하한을 `>= 1.14`로, CI(`.github/workflows/test.yml` `terraform` job)의
`TERRAFORM_VERSION`을 1.14 줄의 마지막 패치 1.14.9로 맞췄다. 규칙은 "CI는 하한 줄을 돌린다"이다(T201·T210). 그래야
`>= 1.14` 선언이 실제로 1.14에서 동작한다는 것을 CI가 증명한다.

그런데 이 규칙은 한쪽만 기계가 지킨다(T210 작업 로그 M2·M3 실측).

- 하한이 CI보다 높으면(예: 하한 `>= 1.15`, CI 1.14.9) `terraform init`이 "Unsupported Terraform Core version"으로 실패한다.
- CI가 하한보다 앞서가면(예: 하한 `>= 1.14`, CI 1.15.x) 아무것도 실패하지 않는다. 그러면 1.14에서 동작한다는 증명이 조용히 사라진다.
  T210이 1.14를 고른 근거(1.14.0부터 테스트 정리 단계가 data source를 다시 읽지 않음)도 더는 CI가 확인하지 않는다.

T210 리뷰가 "CI 버전과 하한 줄 일치 검사"를 후보로 남겼고, 67회차 아키텍처 설계가 이를 이 태스크로 정했다.

## 작업 내용

목적 하나: CI가 하한 줄(major.minor)을 실제로 돌린다는 사실을 CI 검사로 고정한다.

### 하한은 HashiCorp 파서로 읽는다

`.tf`를 텍스트 정규식으로 읽지 않는다. heredoc·주석·`.tf.json`·여러 `terraform` 블록·override 파일을 Terraform 파서처럼
흉내 내게 되기 때문이다. 대신 HashiCorp `terraform-config-inspect`의 JSON 출력에서 `required_core`를 읽는다.

- 버전: `github.com/hashicorp/terraform-config-inspect@v0.0.0-20260904064934-75d64de68c31`.
  `https://proxy.golang.org/github.com/hashicorp/terraform-config-inspect/@latest`(2026-12-19)가 준 값이고 커밋
  `75d64de68c31445dbe4ee8308350e0b6dda1571d`(2026-09-04)다. 정식 태그가 없는 모듈이라 의사 버전으로 고정한다.
- `tfconfig/load_hcl.go` 293~299행: `terraform` 블록의 `required_version`을 문자열로 디코드해 `mod.RequiredCore`에 붙인다.
  문자열이 아닌 식이면 진단 오류가 되고 `main.go`는 진단 오류가 있으면 exit 1이다.
- `tfconfig/module.go` 15행: JSON 키는 `required_core`이고 `omitempty`라 하나도 없으면 키 자체가 빠진다.
- `tfconfig/load.go` 95~121행: `.tf`·`.tf.json`을 읽고 override 파일(`override.tf`, `*_override.tf`)을 기본 파일 뒤에 읽는다.
- Go 툴체인이 내려받는 코드는 Go 체크섬 DB가 확인한다. Go 1.27.5 `src/cmd/go/alldocs.go` 3318~3320행: "The go command defaults
  to downloading modules from the public Go module mirror at proxy.golang.org. It also defaults to validating downloaded modules,
  regardless of source, against the public Go checksum database at sum.golang.org." 1531행: `go run`은 `pkg@version` 인자일 때
  현재 디렉터리의 go.mod를 무시하는 모듈 모드로 빌드한다.

### 하한 문법: `>= MAJOR.MINOR` 하나

Terraform 1.14.9는 `required_version`을 hashicorp/go-version v1.8.0으로 읽는다(Terraform `go.mod` 34행,
`internal/configs/version_constraint.go` 59행 `version.NewConstraint`).

- go-version v1.8.0 `constraint.go` 56~67행: 문자열을 쉼표로 나눠 제약 여러 개로 읽는다.
- 같은 파일 22~25행: 제약 하나는 `^\s*(<=|>=|!=|~>|<|>|=|)\s*(버전)\s*$`이다. Go 정규식(RE2)의 `\s`는 `[\t\n\f\r ]`뿐이다.
  JS `\s`는 NBSP·세로 탭 등도 포함하므로 검사는 `[\t\n\f\r ]`를 그대로 쓴다.
- Terraform `internal/configs/module.go` 223행: 여러 파일의 `required_version`을 모두 모은다. 953행 이후: 모은 제약을 모두
  만족해야 한다. 그래서 제약이 둘 이상이면 "하한 하나"로 볼 수 없다.

검사 규칙(`scripts/ci/check-terraform-version-floor.ts <config-inspect json> <CI 버전>`):

1. `required_core`가 정확히 문자열 하나다. 키 없음·빈 배열·둘 이상·문자열이 아닌 항목·깨진 JSON은 거부한다.
2. 그 문자열이 `>= MAJOR.MINOR`다(앞뒤·사이 공백은 위 Go `\s`만). `~>`, `=`, `>`, 연산자 없음, 쉼표 여러 제약, 패치까지 쓴
   `>= 1.14.0`, `v` 접두, 사전 출시는 거부한다. 하한은 minor 줄로 적는다는 규칙이다.
3. CI 버전은 `MAJOR.MINOR.PATCH`다. `v` 접두·사전 출시·`1.14`는 거부한다.
4. major와 minor가 숫자로 같으면 통과한다. 다르면 두 값을 담아 `::error::`와 exit 1로 실패한다.

### CI 배선

`terraform` job(작업 디렉터리 `deploy/terraform`)의 Module sources 단계 뒤에 세 단계를 둔다.

- `Version floor check tests`: `bun test ./scripts/ci/check-terraform-version-floor.test.ts`.
- `actions/setup-go@d8cbb8045d7f43706b9177cceb36c1f91a6644d5`(v7.1.0 태그, `git ls-remote`로 확인), `go-version: '1.27.5'`
  (`actions/go-versions` `versions-manifest.json`의 최신 안정판, 2026-12-19), `cache: false`.
  action.yml의 `cache` 기본값이 true이고 저장소에 go.sum이 없어 캐시가 쓸모없다.
- `Version floor (terraform-config-inspect)`: config-inspect JSON을 `$RUNNER_TEMP/config-inspect.json`에 쓰고, 검사에
  CI 버전을 리터럴이 아니라 `"$TERRAFORM_VERSION"`으로 준다. job env의 값이 설치 단계와 검사 단계의 유일한 출처다.

테스트 파일의 구조 테스트가 이 배선을 고정한다: 검사 단계가 하나이고 두 줄이 위와 글자 그대로 같다, `TERRAFORM_VERSION`은 job env
한 곳에만 있다(워크플로 env·단계 env에 없음), 설치 단계 URL이 그 값을 쓴다, 검사 앞에 SHA 고정 setup-go가 정확한 버전으로 있다.

`docs/operations/deployment.md` "AWS 첫 배포" 2단계에 CI가 같은 줄인지 확인한다는 구절을 더한다.

### 한계

- 패치는 비교하지 않는다. 1.14.9는 1.14.0이 아니다. "하한 줄의 마지막 패치" 규칙(T210)은 사람이 지킨다.
- config-inspect는 루트 디렉터리만 읽는다. 자식·외부 모듈의 `required_version`은 Terraform이 init에서 따로 확인한다.
- override 파일의 `required_version`: Terraform은 override 쪽이 기존 제약을 대신한다(`internal/configs/module.go` 657~662행).
  config-inspect는 둘 다 `required_core`에 붙이므로 이 검사는 거부한다. 지금 저장소에 override 파일은 없다.
- Dependabot은 `TERRAFORM_VERSION`(env 값)과 config-inspect 의사 버전·Go 버전을 올리지 않는다. 수동으로 올린다.
  setup-go의 SHA는 github-actions 업데이터 대상이다.

### 기각한 대안

- `.tf`를 정규식으로 읽기: 위 이유(Terraform 파서 규칙을 흉내 냄).

## 완료 기준

- [x] 로컬: `bun test ./scripts/ci/check-terraform-version-floor.test.ts` 통과
- [x] 로컬 변이 15개(major만 비교, minor 문자열 앞부분 비교, `~>` 허용, 첫 항목만, 패치 하한 허용, JS `\s`, CI 버전 `v` 접두·사전 출시 허용,
  검사 단계 리터럴 버전, config-inspect `@latest`, setup-go 제거, Go 버전 범위, `required_core` 없음 허용,
  하한 정규식 앞 `^` 제거, Go 공백 집합에서 `\f` 제거)가 모두 테스트를 실패시킨다
- [x] CI: `terraform` job 초록(지금 main 설정 `>= 1.14` + 1.14.9 통과)
- [x] CI 임시 커밋: `>= 1.13` → 새 단계 실패, `~> 1.14` → 새 단계 실패, `>= 1.15` → init이 먼저 실패(새 단계는 건너뜀).
  되돌린 뒤 최종 diff에 없음
- [x] config-inspect 실제 출력을 이 문서에 남긴다(아래 작업 로그)

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-19: 소스로 config-inspect(75d64de)·go-version v1.8.0·Terraform v1.14.9 `internal/configs`의 동작을 확인했다. 검사
  스크립트·테스트·CI 단계·문서를 더했다. 로컬 테스트 37개 통과, 로컬 변이 13개 모두 실패(변이 스크립트는 프로젝트 공유 폴더의
  T213 작업 노트에 둔다). 작업 환경에서는 `go run …@버전`을 돌리지 않았다(도구를 받아 빌드하므로). 실제 출력은 CI에서 확인한다.
- 2026-12-19: PR #226 CI. 임시 커밋을 하나씩 올려 `terraform` job이 끝난 뒤 다음 커밋을 올렸고, 마지막에 되돌림 커밋으로
  `versions.tf`·`test.yml`을 첫 커밋 상태로 돌렸다(첫 커밋 대비 diff 없음).
  - 정상(5d81629): 모든 job 초록. Go는 러너 도구 캐시의 1.27.5(`GOTOOLCHAIN=local`)이고, `go run`이 config-inspect와 의존 모듈을
    받은 뒤 검사 단계가 "CI Terraform 1.14.9의 줄이 required_version ">= 1.14"의 하한 줄과 같다"를 출력했다.
    https://github.com/load28/tooday/actions/runs/50426838789/job/155590377307
  - 출력 확인(982d357, 출력 단계만 임시로 더함): config-inspect JSON의 최상위 키는 `path`, `variables`, `outputs`,
    `required_core`, `required_providers`, `provider_configs`, `managed_resources`, `data_resources`, `module_calls`이고
    `"required_core": ["\u003e= 1.14"]`(JSON 이스케이프된 `>= 1.14`)이다. 전체 출력은 프로젝트 공유 폴더의 T213 작업 노트에 둔다.
    https://github.com/load28/tooday/actions/runs/50427153630/job/155591429528
  - V1 `required_version = ">= 1.13"`(c9c0f0b): init 통과, 새 검사 단계 실패 "CI Terraform 1.14.9의 줄(1.14)이 required_version
    ">= 1.13"의 하한 줄(1.13)과 다르다". 이 검사가 없으면 통과했을 변경이다.
    https://github.com/load28/tooday/actions/runs/50427296802/job/155591990068
  - V2 `required_version = "~> 1.14"`(d20dda2): init 통과, 새 검사 단계 실패 "required_version "~> 1.14": ">= MAJOR.MINOR" 하나여야
    한다". https://github.com/load28/tooday/actions/runs/50427453566/job/155592512187
  - V3 `required_version = ">= 1.15"`(396c96a): init이 먼저 실패 "Unsupported Terraform Core version ... does not support Terraform
    version 1.14.9", 새 검사 단계는 건너뜀(fmt·tflint 통과).
    https://github.com/load28/tooday/actions/runs/50427598364/job/155592986985
  - 임시·되돌림 커밋은 squash 머지로 사라진다.
- 2026-12-19: 리뷰 반영. 리뷰 변이 10개 중 2개(하한 정규식 앞 `^` 제거, Go 공백 집합에서 `\f` 제거)가 테스트 37개를 통과했다.
  거부 사례 `< 2.0, >= 1.14`(하한이 뒤에 오는 여러 제약)를 더하고, 통과 사례가 Go `\s` 다섯 글자 `[\t\n\f\r ]`를 모두 쓰게 했다.
  바꾸기 전 테스트에서 두 변이가 통과하고 바꾼 뒤 실패함을 확인했다. 로컬 테스트 38개 통과, 로컬 변이 15개 모두 실패.
