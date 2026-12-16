# T201 — Terraform 정적 검사(fmt·init·validate)를 CI에서 돌린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`deploy/terraform` 변경을 검사하는 CI 단계가 없다. `.github/workflows`(deploy-pages·images·security·test) 어디에도 terraform이 없다.

- T199는 이 환경의 프록시가 `registry.terraform.io`를 막아 전체 구성의 `terraform validate`를 돌리지 못했고, 새 파일만 떼어 낸
  격리 구성으로 검증했다(T199 작업 로그). 60회차 교훈 6: 이 환경에서는 Terraform 전체 검증이 불가능하다. 61회차에도 같다
  (`terraform init`이 "failed to request discovery document ... Forbidden"으로 실패, 2026-12-16 실측).
- `deploy/terraform/.terraform.lock.hcl`은 커밋되어 있다. provider 7개(aws 6.75.0, cloudinit 2.4.1, helm 3.3.0, null 3.3.2,
  random 3.9.1, time 0.14.2, tls 4.4.2), `zh:` 94줄, `h1:` 7줄.
- `deploy/terraform/versions.tf`: `required_version = ">= 1.10"`.
- 61회차 아키텍처가 60회차 마무리 추천 2순위(다른 후보의 기반)로 골랐다.

## 작업 내용

`.github/workflows/test.yml`에 job `terraform`("Terraform (fmt · validate)")을 더한다. `checks`·`test` job은 바꾸지 않는다.

- 설치: `security.yml`의 gitleaks와 같은 방식이다. `releases.hashicorp.com`의 zip을 받아 고정한 SHA256으로 `sha256sum -c`한 뒤
  `/usr/local/bin`에 둔다. 받는 곳은 `runner.temp`라 저장소 작업 트리에 파일이 생기지 않는다.
  - `TERRAFORM_VERSION: 1.10.5`, `TERRAFORM_SHA256: 0566a24f5332098b15716ebc394be503f4094acba5ba529bf5eb0698ed5e2a90`.
    공식 `terraform_1.10.5_SHA256SUMS`의 `terraform_1.10.5_linux_amd64.zip` 줄과 같다(2026-12-16 확인).
- `CHECKPOINT_DISABLE: '1'`: 공식 "Basic CLI Features": "Checkpoint itself can be entirely disabled for all HashiCorp products by
  setting the environment variable `CHECKPOINT_DISABLE` to any non-empty value." CI에서 버전 확인 호출을 끈다.
- 단계(작업 디렉터리 `deploy/terraform`):
  1. `terraform fmt -check -recursive -diff`
  2. `terraform init -backend=false -lockfile=readonly -input=false`
  3. `terraform validate`
- 권한은 워크플로 기본 `contents: read` 그대로다. path 필터는 두지 않는다. 필수 검사로 걸었을 때 실행되지 않은 job을 기다리며 머무는
  일이 없도록 모든 PR에서 돈다.

### 버전: `required_version`의 하한 줄의 마지막 패치 1.10.5

- releases 색인 기준 1.10 줄의 마지막 패치는 1.10.5다.
- 공식 "Terraform v1.x Compatibility Promises": "Our intention is that Terraform modules written for Terraform v1.0 will continue
  to plan and apply successfully, without required changes, throughout the v1.x releases." 하한에서 통과하면 이후 1.x에서도 통과한다는
  약속이다. 반대로 최신 버전으로만 검사하면 1.10에 없는 문법을 써도 통과해, `>= 1.10` 선언이 거짓이 될 수 있다.
- `required_version`을 올리면 init이 1.10.5에서 실패하므로 CI 버전도 함께 올리게 된다.

### `-lockfile=readonly`, `-backend=false`

- 공식 `terraform init` 문서: "`readonly`: suppress the lockfile changes, but verify checksums against the information already
  recorded."
- 공식 "Dependency Lock File": "include this file in your version control repository". 설치하는 패키지는 lock에 기록된 해시 중
  하나와 맞아야 한다.
- readonly가 오류를 내는 범위: terraform v1.10.5 `internal/command/init.go` 897~906행은 readonly 모드에서 provider 주소가 바뀔 때만
  오류("Provider dependency changes detected")를 내고, 그 밖의 lock 변경은 경고("Provider lock file not updated", 908~915행)로 둔다.
  잠긴 버전이 제약을 벗어나는 경우는 모드와 상관없이 `internal/providercache/installer.go` 253행("locked provider ... does not match
  configured version constraint")이 오류를 낸다.
- 공식 `terraform init` 문서: "To skip backend configuration, use `-backend=false`." validate는 상태와 자격 증명이 필요 없다.

### lock에 linux_amd64 `h1:`을 더한다

첫 CI 실행(커밋 ba0a43d)에서 init은 통과했지만 validate가 provider 7개 모두 "the cached package for ... (in .terraform/providers)
does not match any of the checksums recorded in the dependency lock file"로 실패했다.

- 원인: lock의 `h1:` 7줄은 linux_arm64 값이다(random 3.9.1의 linux_arm64·linux_amd64·darwin_arm64·darwin_amd64 zip으로 h1을 계산해
  대조했다. lock 값 `nozfr…`는 linux_arm64와 같다). `zh:`는 zip 파일의 SHA256이라 init이 zip을 받을 때만 맞춰 볼 수 있고,
  `.terraform/providers`에 풀린 디렉터리는 `h1:`로만 맞춰 볼 수 있다. readonly라 init이 linux_amd64 `h1:`을 lock에 더하지 못해,
  validate가 풀린 provider를 확인할 값이 없다.
- 공식 "Dependency Lock File": "To avoid this problem you can pre-populate checksums for a variety of different platforms in your
  lock file using the `terraform providers lock` command". 공식 `terraform providers lock` 문서: "You can avoid that by pre-populating
  hashes for all of the platforms you intend to use, using the `terraform providers lock` command."
- 그래서 CI 플랫폼 linux_amd64의 `h1:`을 lock에 더한다. 기존 linux_arm64 `h1:`과 `zh:`는 그대로다. 다른 플랫폼은 미리 넣지 않는다.
  운영자가 자기 PC에서 readonly 없이 돌리는 `terraform init`(docs/operations/deployment.md 인프라 단계)은 서명된 `zh:`로 패키지를 확인한 뒤
  자기 플랫폼 `h1:`을 lock에 스스로 더한다. 공식 "Dependency Lock File" "New provider package checksums" 절: "Terraform will add a new
  hash to an existing provider only if the hash is calculated from a package that _also_ matches one of the existing hashes." 그리고
  "After confirming the `zh:` checksum match, Terraform then recorded the corresponding `h1:` checksum". 미리 넣어야 하는 쪽은 lock을
  고칠 수 없는 readonly CI뿐이다.
- 만든 방법: 이 환경은 registry가 막혀 `-fs-mirror`를 썼다. provider 7개의 linux_amd64 zip을 `releases.hashicorp.com`에서 받고, 각 zip의
  SHA256이 lock에 이미 있는 `zh:` 줄과 같은지 확인했다(7개 모두 같음). 공식 문서는 미러로 만든 값은 "the recorded checksums will be those
  reported by the mirror, rather than the origin registry's official checksums"라 적는다. 여기서는 zip이 서명된 `zh:`와 같음을 먼저
  확인했으므로 미러가 공식 패키지다. 루트 제약을 lock의 `constraints`와 같게 둔 격리 구성에 lock을 복사해
  `terraform providers lock -fs-mirror=<미러> -platform=linux_amd64`를 돌렸고, diff는 `h1:` 7줄 추가뿐이다.
  aws·random의 새 `h1:`은 zip 내용으로 직접 계산한 값과도 같다.
- 더한 뒤 CI의 init은 "Provider lock file not updated" 경고도 내지 않는다(커밋 4420821 실행 로그). 더하기 전에는 init이 매번 이
  경고를 냈다(ba0a43d 실행 로그). 경고는 오류가 아니었다.
- linux_amd64 `h1:`이 생겼으므로, 받은 zip은 `zh:`나 `h1:` 중 하나만 맞아도 통과한다. 변이 V5a(아래)가 이를 확인한다. 그래서 체크섬 검사를
  확인하는 변이 V5는 linux_amd64 값 둘(`zh:`와 `h1:`)을 모두 바꾼다.
- 앞으로 provider를 올릴 때(`terraform init -upgrade`)는 `terraform providers lock -platform=linux_amd64 -platform=<자기 플랫폼>`으로
  CI 플랫폼 값을 함께 기록해야 한다. 빠뜨리면 이 job이 validate에서 실패해 알려 준다.

### 한계

- lock은 provider만 잠근다. 공식 "Dependency Lock File": "At present, the dependency lock file tracks only _provider_ dependencies.
  Terraform does not remember version selections for remote modules, and so Terraform will always select the newest available
  module version that meets the specified version constraints." 모듈(eks `~> 21.0`, vpc `~> 6.0`, eks-pod-identity `~> 2.0`)은 매번
  조건에 맞는 최신을 받으므로 상류 모듈 릴리스로 validate 결과가 바뀔 수 있다.
  - 상류 모듈의 새 릴리스가 lock에 없는 provider를 요구하면, 관계없는 PR의 CI도 readonly 때문에 실패한다. 실패 쪽으로 닫히는 것이 의도다.
    모듈 버전 고정은 다음 후보(61회차 아키텍처 노트 "다음 후보" 5)다.
- 호환성 약속 문서는 `terraform fmt` 출력 스타일이 버전마다 같다고 말하지 않는다. 지금 main은 1.10.5와 1.17.3 모두 fmt를 통과한다
  (61회차 아키텍처 실측).

기각한 대안:

- `hashicorp/setup-terraform` 액션: 저장소의 기존 방식(gitleaks)은 액션 대신 고정 버전 바이너리를 체크섬으로 검증한다. 같은 방식을 따른다.
- 최신 1.x로 검사: 위 버전 근거.
- `deploy/terraform/**` path 필터: 위 이유.

## 완료 기준

- [x] 로컬: 설치 단계의 체크섬 확인 통과, `terraform fmt -check -recursive -diff` 통과(1.10.5)
- [x] CI: 변이 없는 커밋에서 `terraform` job 초록
- [x] CI 변이 7개가 각각 기대한 단계에서 실패하고, revert 커밋으로 되돌린다
- [x] lock 변경은 linux_amd64 `h1:` 7줄 추가뿐이다
- [x] `checks`·`test` job과 그 단계는 diff에 없다(main 대비 `test.yml` 삭제 줄 0)

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: `terraform` job 추가. 로컬에서 설치 단계(다운로드, `sha256sum -c` OK, `terraform version` 1.10.5 linux_amd64)와
  `terraform fmt -check -recursive -diff`(exit 0)를 확인했다. init·validate는 이 환경에서 `registry.terraform.io`가 막혀 PR CI로 확인한다.
- 2026-12-16: 첫 CI(ba0a43d)에서 validate가 provider 7개 체크섬 불일치로 실패했다. lock에 linux_amd64 `h1:`이 없어서다(위 절).
  `terraform providers lock -fs-mirror -platform=linux_amd64`로 `h1:` 7줄을 더했다. 미러의 zip 7개는 SHA256이 lock의 `zh:`와 같음을 먼저 확인했다.
- 2026-12-16: PR #212에서 CI 변이. 변이 커밋을 하나씩 올려 `terraform` job이 끝난 뒤 revert 커밋으로 되돌렸다.
  - 정상(4420821): 네 단계 모두 성공. https://github.com/load28/tooday/actions/runs/49800782008/job/153432075238
  - V1 `versions.tf` `required_version` 들여쓰기 깨기 → fmt 실패(exit 3, `-diff`가 그 줄을 보임).
    https://github.com/load28/tooday/actions/runs/49800958261/job/153432870458
  - V2 aws provider `region = var.region_missing` → validate 실패 "Reference to undeclared input variable".
    https://github.com/load28/tooday/actions/runs/49801130384/job/153433425817
  - V3 `aws_s3_bucket.alb_access_logs`에 `not_an_aws_argument = true` → validate 실패 "Unsupported argument". aws provider 스키마가
    실제로 로드됐다는 확인이다. 첫 시도는 `=` 정렬이 어긋나 fmt에서 먼저 실패해 빈 줄로 떼어 다시 올렸다.
    https://github.com/load28/tooday/actions/runs/49801528484/job/153434768273
  - V4 random 제약 `~> 3.6, < 3.9` → init 실패 "locked provider registry.terraform.io/hashicorp/random 3.9.1 does not match configured
    version constraint". lock과 제약 불일치 검사다(readonly와 무관).
    https://github.com/load28/tooday/actions/runs/49801696181/job/153435405979
  - V5a random의 linux_amd64 `zh:`만 변조 → 네 단계 모두 성공. `h1:`이 맞아 통과한다(관찰용).
    https://github.com/load28/tooday/actions/runs/49801863585/job/153435991955
  - V5 random의 linux_amd64 `zh:`와 `h1:` 모두 변조 → init 실패 "the current package for registry.terraform.io/hashicorp/random 3.9.1
    doesn't match any of the checksums previously recorded in the dependency lock file".
    https://github.com/load28/tooday/actions/runs/49802074640/job/153436759335
  - V6 `TERRAFORM_SHA256` 끝 글자 변조 → 설치 실패 "terraform.zip: FAILED", 뒤 단계 건너뜀.
    https://github.com/load28/tooday/actions/runs/49802286841/job/153437437320
  - V7 `required_providers`에 lock에 없는 `hashicorp/local` 추가 → init 실패 "Provider dependency changes detected".
    https://github.com/load28/tooday/actions/runs/49802422854/job/153437836475
  - V7c(대조) V7에 더해 `-lockfile=readonly`를 뺌 → 네 단계 모두 성공. V7을 잡는 것이 readonly 플래그임을 확인한다.
    https://github.com/load28/tooday/actions/runs/49802560818/job/153438430688
  - 변이·revert 커밋은 squash 머지로 사라진다. 마지막 revert 뒤 main 대비 diff는 `test.yml` job 추가, lock `h1:` 7줄, 이 문서, 인덱스 행뿐이다.
- 2026-12-16: 리뷰(#212) 반영. 다른 플랫폼 `h1:`을 미리 넣지 않는 이유를 실제 이유(readonly 없는 init이 자기 플랫폼 `h1:`을 스스로 더함)로
  고쳤다. 공식 문서 "New provider package checksums" 절 원문을 대조했다. 코드 변경 없음.
