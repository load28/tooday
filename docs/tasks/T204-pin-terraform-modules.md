# T204 — 외부 Terraform 모듈을 정확한 버전으로 고정하고, 고정 규칙을 CI(tflint)가 지키게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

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
  `style = "semver"`이면 semver로 읽히지 않는 ref(브랜치 이름 등)도 걸린다. `v6`·`6.9`처럼 부분 버전 ref는 통과한다(아래 한계, 변이 M10).
  - 지금 git 출처는 없다. 그래도 켠다. `terraform_module_version`은 레지스트리 출처만 보므로 출처를 git으로 바꾸면 고정 규칙을 빠져나간다.
    두 규칙이 함께 있어야 레지스트리 출처는 정확한 버전 하나로, git·hg 출처는 semver ref로 정해진다. HTTP·S3·GCS 아카이브 출처는
    두 규칙 모두 보지 않는다(아래 한계, 변이 M9).
- `disabled_by_default = true`(tflint `docs/user-guide/config.md`): "Only enable rules specifically enabled in the config or on the command line.
  All other rules, including defaults, are disabled." `plugin "terraform"` 블록을 적으면 preset이 붙지 않아 번들 규칙 전체가 켜진다
  (tflint v0.66.0 `tflint/config.go` 526~536행: recommended preset은 블록이 없어 플러그인이 자동으로 켜질 때만 붙는다. 작업 로그 R1).
  이 PR 목적은 두 규칙뿐이므로 나머지를 끈다.
- 실패 판정: tflint `docs/user-guide/config.md` 종료 상태 "0: No issues found, 1: Errors occurred, 2: No errors occurred, but issues found".
  두 규칙의 심각도는 WARNING이고, `--minimum-failure-severity`를 주지 않으면 WARNING도 2로 끝나 단계가 실패한다.

### 3. CI: `test.yml`의 `terraform` job에 tflint 설치·실행을 더한다

- 설치는 같은 job의 terraform 설치(T201)와 같은 방식이다. 릴리스 자산 zip을 받아 고정한 SHA256으로 `sha256sum -c`한 뒤 `/usr/local/bin`에 둔다.
  - `TFLINT_VERSION: 0.66.0`: Go 모듈 프록시 `@latest`가 v0.66.0(2026-11-08, 태그 커밋 682cb35)을 가리킨다(2026-12-18 확인).
  - `TFLINT_SHA256: 22be11cadc25cd02401e94c0ccc91aa63467debb8485c2a755d98f4c0a9d1e2e`: v0.66.0 릴리스의 `checksums.txt`
    `tflint_linux_amd64.zip` 줄과 같고, 받은 zip의 SHA256과도 같다(2026-12-18 확인). checksums.txt 자체의 SHA256은
    `d69beed409567ffb05b76bb62c9bdea57b8bc97dd46d02378bbf017c54846e40`.
- checksums.txt의 출처: tflint README가 권하는 `gh attestation verify checksums.txt -R terraform-linters/tflint`를 CI 임시 단계로 돌렸다
  (아래 작업 로그 A1·A1b·A2). 증명의 subject가 checksums.txt SHA256 `d69beed4…6e40`이고, 서명한 워크플로가
  `https://github.com/terraform-linters/tflint/.github/workflows/release.yml@refs/tags/v0.66.0`이다. 이 환경의 `gh`는 이 저장소 밖 API를 못 읽어
  로컬에서는 할 수 없었다. 임시 단계는 되돌렸다. 고정한 SHA256 하나가 같은 보장을 이어 가므로 CI에 남기지 않는다.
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
  어느 플랫폼 것인지 찾아 `terraform providers lock -platform=<그 플랫폼들>`을 다시 돌린다. T201이 넣은 linux_amd64 `h1:`이 Dependabot의 provider
  PR에서도 유지되어 CI의 readonly init이 통과한다.
- 모듈 PR은 lock을 바꾸지 않는다. 같은 파일의 `lookup_hash_architecture`·`update_lockfile_declaration` 첫머리가
  `# NOTE: Only providers are included in the lockfile, modules are not` / `return unless new_req.source_string("type") == "provider"`다.
  그래서 새 모듈 버전이 lock보다 새 provider를 요구하면 그 모듈 PR은 CI의 `-lockfile=readonly` init에서 실패하고, provider(lock)를 먼저 올려야 한다.
- 모듈 버전을 올리는 길은 Dependabot PR(또는 사람이 쓰는 PR)뿐이다. 그 PR의 CI init 로그 "Downloading ... <버전> for eks.kms..." 줄로
  중첩 모듈도 정확 버전인지 확인한다(tflint 규칙은 호출하는 루트만 본다).

### 기각한 대안

- 범위(`~>`) 유지 + lock만: lock은 모듈을 기록하지 않는다(공식, 위 인용). 근본 해결이 아니다.
- 모듈을 저장소에 복사(vendoring): 상류 보안 수정 추적이 끊기고 Dependabot이 올리지 못한다.
- `version =` 줄을 정규식 셸 스크립트로 검사: HCL 블록 구조(여러 줄 값, 주석, 속성 순서)를 정규식으로 읽어야 한다. 같은 일을 하는 공식 린터 규칙이 있다.
- recommended 프리셋 전체 켜기: PR 목적이 둘이 된다. 켰을 때 걸리는 것은 작업 로그에 참고로 남긴다.
- git 출처를 커밋 SHA로만 허용: tflint 규칙에 그 스타일이 없다. `MAJOR.MINOR.PATCH` 태그일 때 레지스트리 버전과 같은 수준이다.

### 한계

- CI의 terraform·tflint 바이너리 버전(`TERRAFORM_VERSION`·`TFLINT_VERSION` env)은 Dependabot이 올리지 않는다. 사람이 PR로 올린다.
- 운영 문서(`docs/operations/deployment.md`)는 바꾸지 않는다. 운영 절차(init·plan·apply)는 그대로다. 고정된 버전을 받을 뿐이다.
- HTTP·S3·GCS 아카이브 출처(Terraform v1.10.5 `website/docs/language/modules/sources.mdx` "HTTP URLs"·"S3 Bucket"·"GCS Bucket")는
  검사 밖이다. `terraform_module_pinned_source`는 go-getter 감지 뒤 스킴이 git·hg가 아니면 건너뛰고, `terraform_module_version`은
  `tfaddr.ParseModuleSource`가 실패하면 건너뛴다. 같은 URL의 아카이브 내용이 바뀌면 고정을 빠져나간다. 지금 저장소에 그런 출처는 없다(변이 M9).
- `style = "semver"`는 부분 버전 ref도 통과시킨다. ruleset v0.17.0은 Masterminds semver v3.5.0 `semver.NewVersion`을 쓰고, 이 함수는 minor·patch가
  없는 버전도 받는다. `?ref=v6`, `?ref=6.9`는 통과한다(변이 M10). `v6` 같은 메이저 태그는 상류가 옮기기도 하므로 한 버전이 아니다.
- T201 태스크 문서 "한계"의 "모듈 버전 고정은 다음 후보" 문장은 지난 기록이라 고치지 않는다. 이 태스크가 그 한계를 해결한다.

## 완료 기준

- [x] 네 모듈 호출이 정확한 버전이고, CI init이 같은 버전을 받는다(lock diff 없음)
- [x] CI: 변이 없는 커밋에서 `terraform` job의 여섯 단계(설치 2, fmt, tflint, init, validate) 모두 성공
- [x] CI 변이 M1~M10이 각각 기대대로 되고, revert 커밋으로 되돌린다
- [x] main 대비 diff: `eks.tf`·`network.tf` 버전 4줄, `.tflint.hcl`(새), `test.yml` terraform job, `dependabot.yml` 항목, 이 문서, 인덱스 행

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-18: 네 모듈 고정, `.tflint.hcl`, `test.yml` tflint 설치·실행, Dependabot terraform 항목. tflint v0.66.0 `checksums.txt`와 받은 zip의
  SHA256 일치를 로컬에서 확인했다. 이 환경은 받은 tflint 바이너리를 실행하지 못하고(자동 모드 차단), `registry.terraform.io`가 막혀 init도 못 한다.
  그래서 실행 확인과 변이는 PR CI로 한다.
- 2026-12-18: PR #216 기준 커밋 f7f55be: `terraform` job 모든 단계 성공. 로그에 `tflint.zip: OK`, `TFLint version 0.66.0`,
  `+ ruleset.terraform (0.17.0-bundled)`. init이 받은 버전은 eks 21.30.2, eks-pod-identity 2.12.0(2곳), kms 4.0.0(eks.kms), vpc 6.9.0으로
  고정 전과 같고, lock 경고("Provider lock file not updated")도 없다. `.terraform.lock.hcl` diff 없음.
  https://github.com/load28/tooday/actions/runs/50187020741/job/154774298417
- 2026-12-18: PR #216에서 CI 변이. 변이 커밋을 하나씩 올려 `terraform` job이 끝난 뒤 revert 커밋으로 되돌렸다. tflint 실패는 모두 종료 코드 2
  (WARNING, "issues found")이고 init·validate는 건너뛰었다.

  | 변이 | 바꾼 것 | 기대 | 결과 |
  | --- | --- | --- | --- |
  | M1 | eks `~> 21.0` | 실패 | tflint `eks.tf:3:3` "should specify an exact version, but a range was found" ([로그](https://github.com/load28/tooday/actions/runs/50187172416/job/154774964358)) |
  | M2 | vpc `>= 6.9.0, < 7.0.0` | 실패 | tflint `network.tf:13:3` "multiple constraints were found" ([로그](https://github.com/load28/tooday/actions/runs/50187310262/job/154775326762)) |
  | M3a | `aws_lb_controller_identity`만 `>= 2.12.0`(다른 pod-identity 호출은 정확 버전) | 실패 | tflint 1건 `eks.tf:42:3` "a range was found" ([로그](https://github.com/load28/tooday/actions/runs/50187409857/job/154775727327)) |
  | M3b | `external_secrets_identity`만 `~> 2.0` | 실패 | tflint 1건 `eks.tf:58:3` "a range was found" ([로그](https://github.com/load28/tooday/actions/runs/50187506610/job/154776032229)) |
  | M4 | vpc `= 6.9.0` (대조) | 통과 | 모든 단계 성공, init이 vpc 6.9.0 받음 ([로그](https://github.com/load28/tooday/actions/runs/50187606507/job/154776408894)) |
  | M5 | eks `version` 줄 삭제 | 실패 | tflint `eks.tf:1:1` "should specify a version" ([로그](https://github.com/load28/tooday/actions/runs/50187777396/job/154777056129)) |
  | M6a | git 출처 모듈 추가, ref 없음 | 실패 | tflint "is not pinned" (`terraform_module_pinned_source`) ([로그](https://github.com/load28/tooday/actions/runs/50187954939/job/154777670333)) |
  | M6b | 같은 모듈 `?ref=main` | 실패 | tflint "uses a ref which is not a semantic version string" ([로그](https://github.com/load28/tooday/actions/runs/50188125184/job/154778270144)) |
  | M6c | 같은 모듈 `?ref=v6.9.0` (대조) | 통과 | 모든 단계 성공, init이 git 모듈을 받음 ([로그](https://github.com/load28/tooday/actions/runs/50188212807/job/154778541274)) |
  | M7 | `.tflint.hcl`의 `exact = true` 삭제 + M1 (대조) | 통과 | 모든 단계 성공, init은 범위로 eks 21.30.2를 받음 ([로그](https://github.com/load28/tooday/actions/runs/50188368050/job/154779105401)) |
  | M8 | `TFLINT_SHA256` 끝 글자 변조 | 실패 | 설치 단계 `tflint.zip: FAILED`, 뒤 단계 모두 건너뜀 ([로그](https://github.com/load28/tooday/actions/runs/50188742057/job/154780410714)) |
  | M9 | HTTP(`https://example.com/vpc-module.zip`)·S3(`s3::https://...`)·GCS(`gcs::https://...`) 출처 모듈 추가 | 검사 밖(통과) | 세 모듈 모두 tflint 이슈 없음. 같은 커밋 대조 두 건만 걸림 ([로그](https://github.com/load28/tooday/actions/runs/50190899341/job/154787660216)) |
  | M10 | git 출처 `?ref=v6`, `?ref=6.9` 추가 | 검사 밖(통과) | 두 모듈 모두 tflint 이슈 없음(같은 실행) |
  | M9·M10 대조 | 같은 커밋에 git `?ref=main`, 레지스트리 vpc `~> 6.0` | 실패 | tflint 정확히 2건: "not a semantic version string", "a range was found", 종료 코드 2 |

  - M6의 git 출처는 실제 저장소(`terraform-aws-modules/terraform-aws-vpc`)를 써서 M6c에서 init·validate까지 통과하게 했다.
  - M7은 이 PR의 검사를 만드는 것이 `exact = true`임을 보인다. 이것이 없으면 `terraform_module_version`은 버전이 있는지만 본다.
  - M9·M10은 리뷰(#216)가 소스로 찾은 검사 범위 밖을 실측한 것이다. 소스 해석과 같다. 같은 커밋(de57f35)에 일곱 모듈을 넣었고, tflint는
    init 앞이라 가짜 URL을 받지 않는다. 결과는 위 한계에 적었다.
- 2026-12-18: 참고 실행 R1(`disabled_by_default` 블록 삭제). `.tflint.hcl`에 `plugin "terraform"` 블록을 preset 없이 적었으므로, 이때는
  recommended가 아니라 번들 규칙 전체가 켜진다(ruleset `docs/rules/README.md`: "All rules are enabled by default, but by setting
  `preset = "recommended"`, you can enable only the rules marked "Recommended""). 13건: `terraform_standard_module_structure` WARNING 1건
  (main.tf 없음), `terraform_documented_outputs` NOTICE 6건, `terraform_documented_variables` NOTICE 6건. 셋 다 Recommended가 아닌 규칙이다.
  다음 후보 재료로만 남긴다. https://github.com/load28/tooday/actions/runs/50188553125/job/154779736431
- 2026-12-18: CI 임시 단계로 checksums.txt 증명 확인.
  - A1 `gh attestation verify checksums.txt -R terraform-linters/tflint` 성공(출력 없음).
    https://github.com/load28/tooday/actions/runs/50188940614/job/154781103700
  - A1b 같은 명령에 `--format json`: subject `checksums.txt` sha256 `d69beed409567ffb05b76bb62c9bdea57b8bc97dd46d02378bbf017c54846e40`,
    서명 워크플로 `release.yml@refs/tags/v0.66.0`. 같은 단계에서 checksums.txt의 linux_amd64 줄이 `TFLINT_SHA256`과 같음을 출력했다.
    https://github.com/load28/tooday/actions/runs/50189109518/job/154781657696
  - A2(대조) checksums.txt 끝에 빈 줄을 더해 다른 SHA256이 되게 함 → "HTTP 404: Not Found (.../attestations/sha256:e402abb7…)", 단계 실패.
    https://github.com/load28/tooday/actions/runs/50189299674/job/154782238949
- 변이·임시 커밋과 revert 커밋은 squash 머지로 사라진다. 마지막 revert 뒤 main 대비 diff는 완료 기준의 파일뿐이다.
- 2026-12-18: 리뷰(#216)·아키텍처 대조 반영. 2절 `disabled_by_default` 설명을 tflint `config.go`에 맞게 고쳤고(preset은 plugin 블록이 없을 때만),
  두 규칙의 실제 범위(레지스트리·git·hg)와 한계(아카이브 출처, 부분 버전 ref), Dependabot 모듈 PR은 lock을 바꾸지 않는다는 줄을 더했다.
  M9·M10을 CI로 실측했다. 코드 변경 없음.
