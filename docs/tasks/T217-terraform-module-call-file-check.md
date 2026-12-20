# T217 — 중첩 모듈 호출이 루트 모듈의 main.tf에만 있는지 CI로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

HashiCorp Standard Module Structure는 중첩 모듈 호출을 `main.tf`에 두라고 한다
(web-unified-docs `content/terraform/v1.14.x/docs/language/modules/develop/structure.mdx` 51~55행):
"`main.tf` should be the primary entrypoint. ... For a complex module, resource creation may be split into multiple files
but any nested module calls should be in the main file."

T215가 `network.tf`·`eks.tf`의 모듈 호출 넷을 `deploy/terraform/main.tf`로 옮겼다. 그런데 이것을 지키는 검사가 없다.
T215 한계 절 116행: tflint `terraform_standard_module_structure`는 `main.tf` 존재와 변수·출력 위치만 보고, 중첩 모듈 호출이
`main.tf`에 있는지는 어떤 규칙도 보지 않는다. 다시 다른 파일에 `module` 블록을 써도 CI는 통과한다.

69회차 아키텍처 설계(68회차 다음 후보 5)가 이를 이 태스크로 정했다.

## 작업 내용

목적 하나: 루트 모듈의 중첩 모듈 호출이 모두 `main.tf`에 있다는 표준 모듈 구조 규칙을 CI 검사로 고정한다.

### 위치는 CI가 이미 만드는 terraform-config-inspect 출력에서 읽는다

T213의 `Version floor` 단계가 `terraform-config-inspect@v0.0.0-20260904064934-75d64de68c31 --json .`의 출력을
`$RUNNER_TEMP/config-inspect.json`에 쓴다. 같은 파일의 `module_calls`를 읽는다. `.tf`를 텍스트로 읽지 않는 이유는 T213과 같다
(`.tf.json`·override 파일·주석을 Terraform 파서처럼 흉내 내게 된다).

config-inspect 커밋 75d64de68c31 소스:

- `tfconfig/module.go` 21행: `ModuleCalls map[string]*ModuleCall \`json:"module_calls"\`` — `omitempty`가 없다.
  45행 `NewModule`이 빈 map으로 만든다. 그래서 출력에 키가 늘 있고, 호출이 없으면 `{}`다.
- `tfconfig/module_call.go` 13행: 호출마다 `pos`(`SourcePos`)가 있다. `tfconfig/source_pos.go` 18~19행: `filename`·`line`.
  `sourcePosHCL`은 HCL 범위의 파일 이름을 그대로 쓴다.
- `tfconfig/load.go` 111행: 파일 경로는 `filepath.Join(dir, name)`이다. 97~100행: 하위 디렉터리는 읽지 않는다.
  그래서 파일 이름(basename)만 비교하면 config-inspect 인자 경로(`.`이면 `main.tf`, 다른 경로면 `deploy/terraform/main.tf`)와
  무관하다. T213 CI 실측 출력(프로젝트 공유 폴더 T213 작업 노트 `main-config-inspect.json`, T215 이전)의 `filename`은
  `eks.tf`·`network.tf`처럼 경로 없이 나온다.
- `tfconfig/load_hcl.go` 565~582행: `module` 블록을 읽을 때마다 `mod.ModuleCalls[name]`을 새 `ModuleCall`(pos 포함)로 바꾼다.
  override 파일은 기본 파일 뒤에 읽으므로(load.go 119~121행) override 파일의 같은 이름 `module` 블록은 pos를 override 파일로 덮는다.
  Terraform은 override 블록을 원래 블록에 합친다(web-unified-docs `.../language/files/override.mdx` 79~85행). 모듈 호출 설정 일부가
  `main.tf` 밖에 있게 되므로 거부가 맞다.
- `terraform init`이 앞 단계에서 구문 오류를 막는다(test.yml `Init` 단계). config-inspect `diagnostics`는 이 검사에서 다루지 않는다.

### 검사 규칙

`scripts/ci/check-terraform-module-call-file.ts <config-inspect json>`:

1. 최상위가 JSON 객체여야 한다(깨진 JSON·`null`·배열 거부).
2. `module_calls` 키가 있어야 한다. 없으면 config-inspect 출력 형식이 바뀐 것이다. `null`·배열이면 거부.
3. 호출마다 객체이고 `pos`가 객체이고 `pos.filename`이 문자열이어야 한다.
4. `path.posix.basename(pos.filename) === 'main.tf'`. 허용 파일 이름은 코드 한 곳(`moduleCallFile`)이다.
   `eks.tf`·`xmain.tf`·`main.tf.json`·`main_override.tf`·`override.tf`·`Main.tf`·` main.tf` 모두 거부한다.
5. 오류는 모아서 호출마다 `::error::` 한 줄로 내고 exit 1. 통과하면 호출 수를 출력한다. `{}`(호출 0개)는 통과한다.

### config-inspect 읽기를 공유한다

`scripts/ci/terraform-config-inspect.ts`의 `readConfigInspect(text)`가 JSON 파싱과 최상위 객체 확인을 맡고, T213
`check-terraform-version-floor.ts`의 `readRequiredCore`와 이 검사가 함께 쓴다. 파싱 오류 문장("JSON으로 읽을 수 없다: ...")은
T213 그대로다. 객체 판정은 `rendered-manifest.ts`의 `fields`를 재사용한다.
T213에서 바뀌는 것은 최상위가 객체가 아닐 때의 메시지뿐이다(전에는 "required_core가 없다"). config-inspect는 늘 `Module` 구조체를
쓰므로(module.go) 그런 출력은 나오지 않는다. `check-terraform-version-floor.test.ts`는 고치지 않고 통과한다.

### CI 배선

`terraform` job의 `Version floor (terraform-config-inspect)` 단계 바로 뒤에 두 단계를 둔다. Version floor 단계 문자열은 그대로다
(T213 구조 테스트가 두 줄을 글자 그대로 고정한다).

- `Module call file check tests`: `working-directory: .`, `bun test ./scripts/ci/check-terraform-module-call-file.test.ts`.
- `Module call file (terraform-config-inspect)`: job 기본 디렉터리(`deploy/terraform`)에서
  `bun ../../scripts/ci/check-terraform-module-call-file.ts "$RUNNER_TEMP/config-inspect.json"`.

테스트 파일의 구조 테스트가 고정한다: 검사 단계는 하나이고 job 기본 디렉터리에서 돈다, 검사 인자는 Version floor 단계가 `>`로
config-inspect 출력을 쓰는 파일과 같은 문자열이다, 검사는 Version floor 단계 뒤에 있다, 테스트 단계는 검사 앞이고 저장소 루트에서 돈다.

### 한계

- 루트 모듈(`deploy/terraform`)만 본다. config-inspect는 하위 디렉터리를 읽지 않으므로 `tests/`의 `run` 블록 안 `module` 등은
  보지 않는다. 중첩 모듈(외부 레지스트리 모듈) 내부 구조는 그 모듈의 몫이다.
- `deployment.md`·README는 바꾸지 않는다(T215와 같다).

## 완료 기준

- [x] 로컬: `bun test ./scripts/ci/check-terraform-module-call-file.test.ts ./scripts/ci/check-terraform-version-floor.test.ts` 통과
  (T213 테스트 무수정)
- [x] 로컬 변이 22개(개발 19개, 리뷰가 찾은 생존 변이 3개)가 모두 테스트를 실패시킨다(아래 작업 로그)
- [x] CI: 모든 job 초록(지금 main 설정에서 새 단계 통과)
- [x] CI 임시 커밋: (a) `module "vpc"`를 `network.tf`로 옮김 → 새 단계만 실패, (b) `override.tf`에 같은 값의 `module "eks"` →
  새 단계 실패. 되돌린 뒤 최종 diff에 `deploy/` 없음

## 대화 기록

> **사용자**: 두 회차 진행하자

## 작업 로그

- 2026-12-20: config-inspect 75d64de68c31 소스(module.go·module_call.go·source_pos.go·load.go·load_hcl.go)와 HashiCorp 문서
  structure.mdx·override.mdx를 직접 열어 설계 근거의 행 번호를 확인했다. 공유 모듈·검사·테스트·CI 단계를 더했다.
  로컬 테스트 62개 통과(새 24개, T213 38개). T213 CI 실측 출력(T215 이전 main, 호출 넷이 `eks.tf`·`network.tf`)에 새 검사를
  돌리면 오류 줄 넷으로 실패하고, 같은 파일로 T213 검사는 그대로 통과한다.
  로컬 변이 19개가 모두 실패한다: basename 대신 `endsWith`·`includes`·경로 포함 비교, 첫 호출만, 키 없음을 `{}`로,
  비객체 항목·pos 없음·비문자열 filename·`module_calls: null`·최상위 배열 통과, 첫 오류에서 멈춤, 파싱 오류 문장 변경(T213 테스트도 실패),
  검사·테스트 단계 삭제, 다른 파일 인자, Version floor 앞으로, 검사가 테스트 앞, 테스트 단계 작업 디렉터리, 검사 단계 작업 디렉터리.
  작업 환경에서는 `go run`·terraform을 돌리지 않았다. 변이 스크립트는 프로젝트 공유 폴더의 T217 작업 노트에 둔다.
- 2026-12-20: PR #229 CI. biome 포매터가 테스트 파일 한 줄을 한 줄로 쓰라고 해서 고쳤다. 그 뒤 모든 job 초록이고 새 단계가
  "중첩 모듈 호출 4개가 모두 main.tf에 있다"를 출력했다. https://github.com/load28/tooday/actions/runs/50560576905/job/156009969604
  임시 커밋을 하나씩 올려 job이 끝난 뒤 다음을 올렸고, 마지막에 되돌림 커밋으로 `deploy/`·`test.yml`을 첫 검사 커밋 상태로 돌렸다
  (그 커밋 대비 diff 없음). 임시·되돌림 커밋은 squash 머지로 사라진다.
  - (a) `module "vpc"` 블록을 글자 그대로 `network.tf`로 옮김: fmt·tflint·init·module sources·version floor 통과, 새 검사 단계 실패
    "module "vpc"이 network.tf:2에 있다", validate·test는 건너뜀.
    https://github.com/load28/tooday/actions/runs/50560857563/job/156010861317
  - (a') 같은 변경에 새 검사 단계만 임시로 `continue-on-error: true`: 새 단계는 같은 오류로 exit 1, validate·test(4 passed) 통과.
    이 검사가 없으면 통과했을 변경이다. https://github.com/load28/tooday/actions/runs/50561147578/job/156011765973
  - (b) vpc를 되돌리고 `override.tf`에 `module "eks" { version = "21.30.2" }`(같은 값), `continue-on-error` 유지: fmt·tflint·init·
    module sources·version floor·validate·test 통과, 새 검사 단계만 "module "eks"이 override.tf:1에 있다"로 exit 1.
    https://github.com/load28/tooday/actions/runs/50561450287/job/156012756968
- 2026-12-20: 리뷰 반영. 리뷰 변이 중 세 개가 테스트를 통과했다: 비교를 대소문자 무시로(`toLowerCase`), 비교 전 `trim`,
  최상위 `null` 통과(`::error::` 없이 TypeError로 끝남). 거부 행 `Main.tf`(Linux에서 다른 파일이고 config-inspect
  `isIgnoredFile`에 걸리지 않음)·` main.tf`와 최상위 `null` 행을 더하고, 검사 규칙 1 문장에 `null`을 적었다.
  바꾸기 전 테스트에서 세 변이가 통과하고 바꾼 뒤 실패함을 확인했다. 로컬 테스트 65개 통과(새 27개, T213 38개), 로컬 변이 22개 모두 실패.
  리뷰가 남긴 `continue-on-error`·`if:`로 검사 단계를 끄는 변경은 모든 CI 검사에 걸친 문제라 이 PR 범위 밖 다음 후보로 둔다.
