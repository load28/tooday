# T206 — 모든 모듈 호출(중첩 포함)의 출처를 허용 목록으로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

## 배경

T204가 외부 모듈을 정확한 버전으로 고정하고 tflint 두 규칙(`terraform_module_version` exact, `terraform_module_pinned_source` semver)으로
지키게 했다. T204 문서 "한계"와 변이 M9·M10이 남긴 빈틈은 셋이다.

- HTTP·S3·GCS 아카이브 출처는 두 규칙 모두 보지 않는다(M9). 같은 URL의 내용이 바뀌면 고정을 빠져나간다.
- git 출처의 부분 버전 ref(`?ref=v6`, `?ref=6.9`)가 `style = "semver"`를 통과한다(M10).
- tflint는 루트 모듈의 호출만 본다. 중첩 모듈(eks 안의 kms 등)의 출처는 보지 않는다.
  tflint `docs/user-guide/calling-modules.md` Caveats: "Issues _must_ be associated with a variable that was passed to the module. If an issue
  within a child module is detected in an expression that does not reference a variable (`var`), it will be discarded." 모듈 `source`는 리터럴이다.

64회차 아키텍처 노트 "T206" 절이 설계다.

## 작업 내용

### 1. 입력: `terraform modules -json`

Terraform v1.10.5 `website/docs/cli/commands/modules.mdx`:

- "This command can be useful for auditing or setting policies on module consumption."
- "The `terraform modules` command requires **Terraform v1.10.0 or later**." CI는 1.10.5, `versions.tf`는 `required_version = ">= 1.10"`.
- `format_version`은 `"1.0"`이고 "For major versions, e.g. `"2.0"`, changes will not be backward-compatible. Reject any input which reports
  an unsupported major version."

소스로 확인한 동작(v1.10.5):

- 중첩 모듈까지 나온다. `internal/moduleref/resolver.go` `findAndTrimReferencedEntries`가 설정의 `ModuleCalls`로 내부 manifest 항목을 찾고
  `cfg.Children`을 따라 내려간다. 키는 경로를 `.`으로 이은 것(`eks.kms`)이다. 설정이 부르지 않는 manifest 항목은 나오지 않는다.
- 항목은 `key`·`source`·`version` 세 문자열이다(`internal/moduleref/record.go` `Record`). 모듈이 없으면 `"modules": []`다(`NewResolver`가 빈 슬라이스로 시작).
- `source`는 정규형이다. `internal/modsdir/manifest.go` 104~110행이 manifest를 읽을 때 `moduleaddrs.ParseModuleSource(...).String()`으로 다시 쓴다.
  설치할 때도 `req.SourceAddr.String()`으로 적는다(`internal/initwd/module_install.go` 406·715·815행).
  레지스트리 주소의 `String()`은 호스트를 붙인다(terraform-registry-address v0.2.3 `module_package.go` `String()` = `Host.ForDisplay() + "/" + ...`).
  로컬 경로는 `path.Clean` 뒤 `../`로 시작하지 않으면 `./`를 붙인다(`internal/getmodules/moduleaddrs/source_parsing.go` 99~133행).
  그래서 원문(HCL)이 아니라 정규형 문자열을 검사한다. 실제 CI 출력은 작업 로그 C3.
- `.terraform/modules/modules.json`을 직접 읽지 않는다. Terraform 내부 파일이라 형식 약속이 없다. `terraform modules -json`은 `format_version` 약속이 있다.

### 2. 검사: `scripts/ci/check-terraform-module-sources.ts`

`bun scripts/ci/check-terraform-module-sources.ts <modules.json>`. 허용 목록 밖은 모두 거부한다(기본 거부).

1. 로컬 경로: `./` 또는 `../`로 시작. 근거 Terraform v1.10.5 `website/docs/language/modules/sources.mdx` Local Paths:
   "A local path must begin with either `./` or `../` to indicate that a local path is intended".
2. 공개 레지스트리: 주소 문법 `[<HOSTNAME>/]<NAMESPACE>/<NAME>/<PROVIDER>[//<SUBDIR>]`(terraform-registry-address v0.2.3 `module.go`
   `ParseModuleSource`, Terraform 1.10.5 `go.mod`가 쓰는 버전).
   - `//` 앞이 패키지 주소다. 세 부분이면 호스트 생략, 네 부분이면 첫 부분이 정확히 `registry.terraform.io`여야 한다.
     호스트 생략 형태는 `modules.mdx` 예시(`terraform-aws-modules/iam/aws`)에 있고, 정규형은 호스트를 붙인다. 둘 다 같은 주소 문법이다.
   - NAMESPACE·NAME `^[0-9A-Za-z](?:[0-9A-Za-z-_]{0,62}[0-9A-Za-z])?$`, PROVIDER `^[0-9a-z]{1,64}$`(같은 파일 39~40행).
     두 패턴은 글자 그대로 같아야 한다. 검사 패턴이 Terraform 레지스트리 문법보다 느슨하면, Terraform이 원격 출처로 받은 주소를
     레지스트리로 통과시킨다. 스킴이 있는 URL은 `//`가 없어도 원격으로 그대로 남는다(v1.10.5 `internal/getmodules/moduleaddrs/detect_remote_shorthands.go`
     37~41행 "Valid URL"). 그래서 `https:o/n/aws`가 세 부분 모양으로 출력에 나올 수 있다.
   - `version`(설치된 정확 버전)이 비어 있지 않을 것. manifest에 버전을 적는 곳은 레지스트리 설치뿐이다
     (v1.10.5 `internal/initwd/module_install.go` 711~713행 `installRegistryModule`, 로컬 403행·go-getter 812행에는 `Version`이 없다).
   - `//SUBDIR`는 보지 않는다. 출처가 아니라 받은 패키지 안의 폴더 선택이다.
3. 그 밖(git, hg, HTTP(S) 아카이브, `s3::`, `gcs::`, 다른 레지스트리 호스트, 절대 경로, `file://` 등)은 거부한다.
   git은 지금 쓰는 곳이 없어 열지 않는다. 필요해지면 이 스크립트를 바꾸는 PR로 의식적으로 연다.

입력 검사(빈 훑기 방지): JSON 파싱 실패, `format_version`이 문자열이 아니거나 주 번호가 1이 아님, `modules`가 배열이 아님,
**모듈 0개**, 항목의 `key`·`source`·`version`이 문자열이 아님 → 실패. 이 저장소는 모듈 호출이 있으므로 0개면 init이나 명령이 잘못 돈 것이다.

실패하면 항목마다 `::error::모듈 <key>(source "<source>"): <사유>`를 찍는다(중첩 위치가 키로 보인다). 나쁜 항목을 모두 보고한다.
통과하면 항목마다 `key`·`source`·`version`을 한 줄씩 찍는다.

### 3. CI: `test.yml`의 `terraform` job

init 뒤, validate 앞에 세 단계를 넣는다.

1. `oven-sh/setup-bun`(checks job과 같은 SHA, `bun-version-file: package.json`).
2. `Module source check tests`: `bun test ./scripts/ci/check-terraform-module-sources.test.ts`(저장소 루트).
3. `Module sources (terraform modules -json)`: `terraform modules -json > "$RUNNER_TEMP/modules.json"` 뒤 검사.

validate 앞에 두는 이유: init은 프로바이더를 띄우지 않고(v1.10.5 `internal/command/init.go`에 `terraform.NewContext`가 없다),
validate는 `terraform.NewContext` → `Validate`로 프로바이더 스키마를 읽는다(`internal/command/validate.go` 91·97행).
거부할 트리가 프로바이더 실행까지 가지 않는다.

### 4. `.tflint.hcl`: `terraform_module_pinned_source`를 지운다

이 검사가 같은 판단을 더 엄격하게(git 자체 거부, 중첩 포함) 한다. 남겨 두면 같은 입력을 두 규칙이 다르게 판정한다
(루트 `git::...?ref=v1.2.3`을 tflint는 통과, 스크립트는 거부). `terraform_module_version`(exact)은 남긴다.
루트 호출의 **버전 제약 문자열**이 정확한지는 HCL에만 있고 `modules -json`에는 설치된 버전만 있다.
역할: tflint = 루트 제약의 정확성, 이 검사 = 트리 전체 출처 종류.

### 기각한 대안

- tflint-ruleset-opa: README "NOTE: This plugin is experimental. This means frequent breaking changes." 공급망을 지키려고 실험 단계 바이너리를
  하나 더 들인다. 또 위 Caveats대로 중첩 모듈의 리터럴 `source`를 못 본다. 다시 볼 조건: 실험 표시를 떼고 중첩 모듈까지 보게 되면.
- `.terraform/modules/modules.json` 직접 읽기: 위 1절.
- jq 셸 검사: 주소 문법을 jq 정규식으로 쓰면 읽기 어렵고 테스트 표를 붙이기 어렵다. CI 검사 선례(`check-alb-request-validation.ts`)도 bun이다.
- `terraform_module_pinned_source` 남기기: 위 4절.

### 한계

- 중첩 모듈의 **버전 제약**이 범위인지는 못 본다. `modules -json`은 설치된 버전만 준다. 지금 eks의 kms는 `"4.0.0"` 정확이다.
  Dependabot 모듈 PR의 CI 출력(이 검사의 통과 줄)에서 중첩 버전을 확인하는 절차는 T204 그대로다.
- 검사는 init 뒤라 거부할 출처도 init이 먼저 내려받는다. init의 모듈 설치는 소스를 받아 설정(HCL)을 읽는 일이다
  (`website/docs/cli/commands/init.mdx` "Child Module Installation": "the source code for referenced modules is retrieved from the locations given").
  프로바이더는 띄우지 않는다(위 3절). 모듈이 lock에 없는 프로바이더를 요구하면 `-lockfile=readonly`가 init을 실패시킨다
  (`internal/command/init.go` 897~906행 "Provider dependency changes detected").
- 레지스트리가 돌려주는 실제 내려받기 주소는 보지 않는다. 레지스트리 주소와 설치 버전까지만 본다.
- T204 문서의 한계(M9·M10)는 지난 기록이라 고치지 않는다. 이 태스크가 그 두 빈틈과 중첩 모듈 출처를 닫는다.

## 완료 기준

- [x] `scripts/ci/check-terraform-module-sources.test.ts`(bun:test, 스크립트를 프로세스로 실행)
  - 통과: 실제 트리 모양(레지스트리 루트 4 + 중첩 kms + 중첩 로컬 `./modules/...`·`../_user_data`), 호스트 생략, `//subdir`(두 형태),
    경계 3행(NAME 64자, 가운데 `_`가 있는 이름, PROVIDER 64자), `format_version` `1.1`.
  - 출처 거부 23행: HTTP·S3·GCS·git(전체 semver ref)·hg·다른 레지스트리·호스트 앞부분만 같은 것·두 부분·다섯 부분(두 형태)·PROVIDER 대문자·
    NAMESPACE 하이픈 시작·절대 경로·`file:///x`·`.terraform/modules/x`·`.../x`·빈 출처·스킴 있는 URL(`https:o/n/aws`)·NAME에 점·
    NAME 하이픈 끝·PROVIDER 뒤에 점·NAME 65자·PROVIDER 65자. 레지스트리인데 버전 빈 값.
  - 좋은 항목 사이의 중첩 나쁜 항목 하나(메시지에 `eks.kms`), 나쁜 항목 둘을 모두 보고.
  - 입력 형식 거부 11행 + 인자 없음.
- [x] 검사 변이 25개(개발 15 + 리뷰 R1~R7 + 조이기 T1~T3)가 모두 1개 이상 실패한다(작업 로그).
- [x] CI 변이 C1(아카이브)·C2(git)가 이 검사에서 실패, C3(main 그대로) 통과. 변이는 revert 커밋으로 되돌린다.
- [x] 바꾸지 않을 쪽: fmt·tflint(module_version exact)·init(readonly)·validate 그대로, `.terraform.lock.hcl` diff 없음.

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-18: 아키텍처 설계(64회차 PR 1). 개발 검토에서 이견 없음. 세부 둘(검사 위치 init 뒤·validate 앞, `//subdir`은 판정에 안 씀)을
  보고했고 아키텍처가 받아들였다.
- 2026-12-18: 구현. 이 환경은 `registry.terraform.io`가 막혀 init을 못 하므로 실제 `modules -json`은 PR CI(C3)로 본다.
  테스트 37 pass, biome check 통과, 스크립트 tsc(strict, bun 타입) 통과.
- 2026-12-18: 검사 변이 15개 모두 실패(스크립트는 저장소 밖).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | M1 0개 검사 제거 | 1 | 모듈 0개 |
  | M2 format 주 번호 검사 제거 | 2 | `2.0`, `10.0` |
  | M2b 주 번호를 `startsWith('1')`로 | 1 | `10.0` |
  | M3 호스트 비교를 `startsWith`로 | 1 | 호스트 앞부분만 같은 것 |
  | M4a 세 부분 검사를 "네 부분 아님"으로 | 1 | 다섯 부분(호스트 없음) |
  | M4b 네 부분 검사 제거(호스트만 비교) | 1 | 다섯 부분(호스트 + 네 부분) |
  | M5 버전 빈 값 검사 제거 | 1 | 레지스트리인데 버전 빈 값 |
  | M6 로컬 판정을 `.` 시작으로 | 2 | `.terraform/modules/x`, `.../x` |
  | M7 첫 실패만 보고 | 1 | 나쁜 항목 둘 모두 보고 |
  | M8 PROVIDER 패턴을 이름 패턴으로 | 1 | PROVIDER 대문자 |
  | M9 `../` 로컬 거부(조이기) | 25 | 실제 트리 모양 외 |
  | M10 항목 타입 검사 제거 | 2 | source가 문자열 아님, key 없음 |
  | M11 JSON 파싱 실패 처리 제거 | 1 | 깨진 JSON |
  | M12 `//subdir` 분리 제거 | 2 | `//subdir` 두 형태 |
  | M13 네 부분이면 호스트 무시 | 2 | 다른 레지스트리, 호스트 앞부분만 같은 것 |
- 2026-12-18: PR #220 첫 커밋 CI(C3, 저장소 그대로): `terraform` job 모든 단계 성공. 테스트 37 pass, init의 lock 경고 없음, validate 성공.
  `terraform modules -json`의 실제 항목 10개(검사의 통과 줄). 출처는 정규형(레지스트리는 호스트 포함, 로컬은 `./`·`../`)이다.
  https://github.com/load28/tooday/actions/runs/50268585654/job/155044825909

  | key | source | version |
  | --- | --- | --- |
  | `aws_lb_controller_identity` | `registry.terraform.io/terraform-aws-modules/eks-pod-identity/aws` | 2.12.0 |
  | `external_secrets_identity` | `registry.terraform.io/terraform-aws-modules/eks-pod-identity/aws` | 2.12.0 |
  | `vpc` | `registry.terraform.io/terraform-aws-modules/vpc/aws` | 6.9.0 |
  | `eks` | `registry.terraform.io/terraform-aws-modules/eks/aws` | 21.30.2 |
  | `eks.fargate_profile` | `./modules/fargate-profile` | (빈 값) |
  | `eks.self_managed_node_group` | `./modules/self-managed-node-group` | (빈 값) |
  | `eks.eks_managed_node_group` | `./modules/eks-managed-node-group` | (빈 값) |
  | `eks.kms` | `registry.terraform.io/terraform-aws-modules/kms/aws` | 4.0.0 |
  | `eks.self_managed_node_group.user_data` | `../_user_data` | (빈 값) |
  | `eks.eks_managed_node_group.user_data` | `../_user_data` | (빈 값) |

- 2026-12-18: PR #220에서 CI 변이. 변이 커밋을 올려 `terraform` job이 끝난 뒤 revert 커밋으로 되돌렸다. 두 변이 모두 `version` 줄을 지웠다
  (레지스트리가 아닌 출처에는 버전 제약을 쓸 수 없다). 받을 수 있는 실제 주소라 init이 성공한 뒤 이 검사에서 걸린다.

  | 변이 | 바꾼 것 | tflint | init | 이 검사 |
  | --- | --- | --- | --- | --- |
  | C1 | vpc `source = "https://github.com/terraform-aws-modules/terraform-aws-vpc/archive/refs/tags/v6.9.0.zip//terraform-aws-vpc-6.9.0"` | 통과 | 성공("Downloading https://...v6.9.0.zip for vpc") | 실패: `모듈 vpc(source "https://github.com/...//terraform-aws-vpc-6.9.0"): 공개 레지스트리(registry.terraform.io)도 로컬 경로(./, ../)도 아닌 출처다` ([로그](https://github.com/load28/tooday/actions/runs/50269067247/job/155046464561)) |
  | C2 | vpc `source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=v6.9.0"` | 통과(pinned_source 지움) | 성공("Downloading git::...?ref=v6.9.0 for vpc") | 실패: 같은 사유, 키 `vpc` ([로그](https://github.com/load28/tooday/actions/runs/50269650233/job/155048435839)) |

  두 실행 모두 validate는 건너뛰었다(검사 단계 실패). 되돌린 뒤 `deploy/terraform`은 첫 커밋과 diff 없음(`.terraform.lock.hcl` 포함).
- 2026-12-18: 리뷰(#220 코멘트) 반영. 레지스트리 이름·PROVIDER 패턴의 앵커·길이 상한·끝 글자 규칙이 테스트로 고정되지 않아
  리뷰 변이 R1~R7이 기존 37개를 모두 통과했다. 거부 6행과 경계 통과 3행을 더해 46 pass, 아래 10개 변이가 모두 실패한다.

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | R1 이름 패턴 `$` 제거 | 4 | 스킴 있는 URL, NAME에 점, NAME 하이픈 끝 |
  | R2 PROVIDER 패턴 `$` 제거 | 2 | PROVIDER 뒤에 점, PROVIDER 65자 |
  | R3 이름 상한 `{0,62}` → `*` | 1 | NAME 65자 |
  | R4 PROVIDER 상한 `{1,64}` → `+` | 1 | PROVIDER 65자 |
  | R5 이름 끝 글자 규칙 제거 | 1 | NAME 하이픈 끝 |
  | R6 이름에 `.` 허용 | 1 | NAME에 점 |
  | R7 NAME 검사 제거 | 3 | NAME에 점, NAME 하이픈 끝, NAME 65자 |
  | T1 이름 상한을 63자로 조이기 | 1 | NAME 64자 통과 |
  | T2 이름에 `_` 금지 | 1 | 가운데 `_`가 있는 이름 통과 |
  | T3 PROVIDER 상한을 63자로 조이기 | 1 | PROVIDER 64자 통과 |
