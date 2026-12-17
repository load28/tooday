# T204 — 외부 Terraform 모듈을 정확한 버전으로 고정하고, 고정 규칙을 CI(tflint)가 지키게 한다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: -

## 배경

외부 모듈 네 호출이 버전 범위(`~>`)로 걸려 있다. 상류 모듈이 새 릴리스를 내면 우리 PR 없이 다음 `terraform init`이 받는 코드가 바뀐다.

- `deploy/terraform/eks.tf` 2~3행 `terraform-aws-modules/eks/aws` `~> 21.0`, 41~42행·57~58행 `terraform-aws-modules/eks-pod-identity/aws`
  `~> 2.0`(2곳), `deploy/terraform/network.tf` 12~13행 `terraform-aws-modules/vpc/aws` `~> 6.0`.
- lock은 모듈을 잠그지 않는다. 공식 "Dependency Lock File": "Terraform does not remember version selections for remote modules, and so
  Terraform will always select the newest available module version that meets the specified version constraints."(T201 "한계"에 이미 인용,
  T201은 모듈 고정을 다음 후보로 남겼다)
- main CI가 실제로 받는 버전(run 49810816616 커밋 8491452, run 50184618859 커밋 f8ec5be, 둘 다 같음):
  eks 21.30.2, eks-pod-identity 2.12.0(2곳), vpc 6.9.0, eks 안의 kms 4.0.0.
- `.github/dependabot.yml`에 terraform 생태계가 없다. 범위만 정확 버전으로 바꾸면 보안 수정 릴리스가 나와도 알려 주는 곳이 없다.
- 63회차 아키텍처 노트 "T204" 절이 설계다.

## 작업 내용

### 1. 네 모듈 호출을 지금 받는 정확한 버전으로 고정한다

| 파일·행 | 모듈 | 전 | 후 |
| --- | --- | --- | --- |
| `eks.tf` 3행 | `terraform-aws-modules/eks/aws` | `~> 21.0` | `21.30.2` |
| `eks.tf` 42행 | `terraform-aws-modules/eks-pod-identity/aws` | `~> 2.0` | `2.12.0` |
| `eks.tf` 58행 | `terraform-aws-modules/eks-pod-identity/aws` | `~> 2.0` | `2.12.0` |
| `network.tf` 13행 | `terraform-aws-modules/vpc/aws` | `~> 6.0` | `6.9.0` |

- 공식 "Version Constraints"(terraform v1.10.5 `website/docs/language/expressions/version-constraints.mdx` 48행): "`=`, no operator —
  Allows only one exact version number. Cannot be combined with other conditions." 같은 문서 "Module versions"(82~88행): "Require specific
  versions to ensure that updates only happen when convenient to you when your infrastructure depencds on third-party modules."(원문 철자 그대로)
  범위는 "your organization consistently uses semantic versioning for modules it maintains"일 때다. terraform-aws-modules는 우리 조직 모듈이 아니다.
- 연산자 없는 맨 버전으로 적는다. `=`와 뜻이 같고(위 표), tflint 규칙도 둘 다 받는다(아래). 더 단순한 쪽이다.
- 지금 CI가 받는 버전과 같으므로 init 결과와 `.terraform.lock.hcl`은 바뀌지 않는다(아래 작업 로그에서 확인).
- 중첩 모듈(eks 안의 kms)은 호출하는 상류 모듈이 정한다. eks v21.30.2는 kms를 `version = "4.0.0"`으로 이미 정확히 고정한다.
  아래 tflint 규칙은 우리 루트 모듈의 호출만 본다.

### 2. 고정 규칙을 CI의 tflint가 지킨다 (`deploy/terraform/.tflint.hcl`)

```hcl
config {
  disabled_by_default = true
}

plugin "terraform" {
  enabled = true
}

rule "terraform_module_version" {
  enabled = true
  exact   = true
}

rule "terraform_module_pinned_source" {
  enabled = true
  style   = "semver"
}
```

- 두 규칙은 tflint에 내장된 번들 플러그인 tflint-ruleset-terraform의 규칙이다. tflint v0.66.0의 go.mod가 `tflint-ruleset-terraform v0.17.0`을 담는다.
  tflint `docs/user-guide/plugins.md` "Bundled plugin": "built directly into TFLint binary ... can be used without installation."
  그래서 `tflint --init`(플러그인 다운로드)이 필요 없다.
- `terraform_module_version`(ruleset v0.17.0 `rules/terraform_module_version.go`): 레지스트리 주소로 해석되는 출처만 본다
  (`tfaddr.ParseModuleSource`가 실패하면 건너뜀). 버전이 없으면 "should specify a version", `exact = true`이면 조건이 둘 이상일 때
  "multiple constraints were found", 정규식 `^=?\s*MAJOR.MINOR.PATCH(-pre)?(+build)?$`에 맞지 않으면 "a range was found"를 낸다.
- `terraform_module_pinned_source`(같은 버전 `rules/terraform_module_pinned_source.go`): git·hg 출처가 `ref`/`rev` 없이 걸리면 "is not pinned",
  `style = "semver"`이면 semver로 읽히지 않는 ref(브랜치 이름 등)도 걸린다.
  - 지금 git 출처는 없다. 그래도 켠다. `terraform_module_version`은 레지스트리 출처만 보므로 출처를 git으로 바꾸면 고정 규칙을 빠져나간다.
    두 규칙이 함께 있어야 "외부 모듈 호출은 한 버전으로 정해진다"가 출처와 상관없이 선다.
- `disabled_by_default = true`(tflint `docs/user-guide/config.md`): "Only enable rules specifically enabled in the config or on the command line.
  All other rules, including defaults, are disabled." 번들 플러그인의 기본 `preset = "recommended"` 규칙들(사용 안 하는 선언 등)은 이 PR 목적이 아니다.
- 실패 판정: tflint `docs/user-guide/config.md` 종료 상태 "0: No issues found, 1: Errors occurred, 2: No errors occurred, but issues found".
  두 규칙의 심각도는 WARNING이고, `--minimum-failure-severity`를 주지 않으면 WARNING도 2로 끝나 단계가 실패한다.

### 3. CI: `test.yml`의 `terraform` job에 tflint 설치·실행을 더한다

- 설치는 같은 job의 terraform 설치(T201)와 같은 방식이다. 릴리스 자산 zip을 받아 고정한 SHA256으로 `sha256sum -c`한 뒤 `/usr/local/bin`에 둔다.
  - `TFLINT_VERSION: 0.66.0`: Go 모듈 프록시 `@latest`가 v0.66.0(2026-11-08, 태그 커밋 682cb35)을 가리킨다(2026-12-18 확인).
  - `TFLINT_SHA256: 22be11cadc25cd02401e94c0ccc91aa63467debb8485c2a755d98f4c0a9d1e2e`: v0.66.0 릴리스의 `checksums.txt`
    `tflint_linux_amd64.zip` 줄과 같고, 받은 zip의 SHA256과도 같다(2026-12-18 확인). checksums.txt 자체의 SHA256은
    `d69beed409567ffb05b76bb62c9bdea57b8bc97dd46d02378bbf017c54846e40`.
- 단계 `Lint (tflint)`: `tflint --format=compact`, 작업 디렉터리 `deploy/terraform`. fmt 다음, init 앞이다.
  tflint는 루트 모듈의 블록만 읽고(`call_module_type` 기본 local, 우리 루트에 local 모듈 호출 없음) 다운로드가 필요 없다.
  init 앞에 두면 출처를 바꾼 변이가 init의 모듈 다운로드보다 먼저 tflint에서 판정된다.
- job 이름을 `Terraform (fmt · lint · validate)`로 바꾼다. job id `terraform`은 그대로다. main 브랜치 보호의 필수 검사는 없다
  (`GET /repos/load28/tooday/branches/main` 응답 `protected: false`, 2026-12-18).

### 4. Dependabot에 terraform 생태계를 더한다

- `package-ecosystem: terraform`, `directory: /deploy/terraform`. 주기·PR 한도·그룹은 기존 항목과 같다(weekly, monday, Asia/Seoul, 5,
  `minor-and-patch`).
- GitHub Docs "Supported ecosystems and repositories" Terraform 절: "Modules hosted on Terraform Registry or a publicly reachable Git repository.",
  "Terraform providers.". 같은 표의 지원 버전 ">= 0.13, <= 1.15.x"에 CI 1.10.5와 `required_version = ">= 1.10"`이 들어간다.
- lock의 `h1:`: dependabot-core `terraform/lib/dependabot/terraform/file_updater.rb`의 `lookup_hash_architecture`가 lock의 기존 `h1:`이
  어느 플랫폼 것인지 찾아 `terraform providers lock -platform=<그 플랫폼들>`을 다시 돌린다. T201이 넣은 linux_amd64 `h1:`이 Dependabot PR에서도
  유지되어 CI의 readonly init이 통과한다.
- 모듈 버전을 올리는 길은 Dependabot PR(또는 사람이 쓰는 PR)뿐이다. 그 PR의 CI init 로그 "Downloading ... <버전> for eks.kms..." 줄로
  중첩 모듈도 정확 버전인지 확인한다(tflint 규칙은 호출하는 루트만 본다).

### 기각한 대안

- 범위(`~>`) 유지 + lock만: lock은 모듈을 기록하지 않는다(공식, 위 인용). 근본 해결이 아니다.
- 모듈을 저장소에 복사(vendoring): 상류 보안 수정 추적이 끊기고 Dependabot이 올리지 못한다.
- `version =` 줄을 정규식 셸 스크립트로 검사: HCL 블록 구조(여러 줄 값, 주석, 속성 순서)를 정규식으로 읽어야 한다. 같은 일을 하는 공식 린터 규칙이 있다.
- recommended 프리셋 전체 켜기: PR 목적이 둘이 된다. 켰을 때 걸리는 것은 작업 로그에 참고로 남긴다.
- git 출처를 커밋 SHA로만 허용: tflint 규칙에 그 스타일이 없다. semver 태그가 레지스트리 버전과 같은 수준이다.

### 한계

- CI의 terraform·tflint 바이너리 버전(`TERRAFORM_VERSION`·`TFLINT_VERSION` env)은 Dependabot이 올리지 않는다. 사람이 PR로 올린다.
- 운영 문서(`docs/operations/deployment.md`)는 바꾸지 않는다. 운영 절차(init·plan·apply)는 그대로다. 고정된 버전을 받을 뿐이다.
- T201 태스크 문서 "한계"의 "모듈 버전 고정은 다음 후보" 문장은 지난 기록이라 고치지 않는다. 이 태스크가 그 한계를 해결한다.

## 완료 기준

- [ ] 네 모듈 호출이 정확한 버전이고, CI init이 같은 버전을 받는다(lock diff 없음)
- [ ] CI: 변이 없는 커밋에서 `terraform` job의 다섯 단계(설치 2, fmt, tflint, init, validate) 모두 성공
- [ ] CI 변이 M1~M8이 각각 기대대로 되고, revert 커밋으로 되돌린다
- [ ] main 대비 diff: `eks.tf`·`network.tf` 버전 4줄, `.tflint.hcl`(새), `test.yml` terraform job, `dependabot.yml` 항목, 이 문서, 인덱스 행

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-18: 네 모듈 고정, `.tflint.hcl`, `test.yml` tflint 설치·실행, Dependabot terraform 항목. tflint v0.66.0 `checksums.txt`와 받은 zip의
  SHA256 일치를 로컬에서 확인했다. 이 환경은 받은 tflint 바이너리를 실행하지 못하고(자동 모드 차단), `registry.terraform.io`가 막혀 init도 못 한다.
  그래서 실행 확인과 변이는 PR CI로 한다.
