# T201 — Terraform 정적 검사(fmt·init·validate)를 CI에서 돌린다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: -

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

### 한계

- lock은 provider만 잠근다. 공식 "Dependency Lock File": "At present, the dependency lock file tracks only _provider_ dependencies.
  Terraform does not remember version selections for remote modules, and so Terraform will always select the newest available
  module version that meets the specified version constraints." 모듈(eks `~> 21.0`, vpc `~> 6.0`, eks-pod-identity `~> 2.0`)은 매번
  조건에 맞는 최신을 받으므로 상류 모듈 릴리스로 validate 결과가 바뀔 수 있다.
  - 상류 모듈의 새 릴리스가 lock에 없는 provider를 요구하면, 관계없는 PR의 CI도 readonly 때문에 실패한다. 실패 쪽으로 닫히는 것이 의도다.
    모듈 버전 고정은 다음 후보(61회차 아키텍처 노트 "다음 후보" 5)다.
- lock의 `h1:` 7줄은 linux_amd64 값이 아니다(random 3.9.1 linux_amd64 zip으로 계산한 h1과 다름). 그래서 CI의 init은 매번
  "Provider lock file not updated" 경고를 낸다. 오류가 아니다. linux_amd64 패키지와 맞는 값은 `zh:` 줄이다(random은
  `zh:60b4f8…4097`, 공식 `terraform-provider-random_3.9.1_SHA256SUMS`의 linux_amd64 값).
- 호환성 약속 문서는 `terraform fmt` 출력 스타일이 버전마다 같다고 말하지 않는다. 지금 main은 1.10.5와 1.17.3 모두 fmt를 통과한다
  (61회차 아키텍처 실측).

기각한 대안:

- `hashicorp/setup-terraform` 액션: 저장소의 기존 방식(gitleaks)은 액션 대신 고정 버전 바이너리를 체크섬으로 검증한다. 같은 방식을 따른다.
- 최신 1.x로 검사: 위 버전 근거.
- `deploy/terraform/**` path 필터: 위 이유.

## 완료 기준

- [x] 로컬: 설치 단계의 체크섬 확인 통과, `terraform fmt -check -recursive -diff` 통과(1.10.5)
- [ ] CI: 변이 없는 커밋에서 `terraform` job 초록
- [ ] CI 변이 7개가 각각 기대한 단계에서 실패하고, revert 커밋으로 되돌린다
- [ ] `checks`·`test` job과 그 단계는 diff에 없다

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: `terraform` job 추가. 로컬에서 설치 단계(다운로드, `sha256sum -c` OK, `terraform version` 1.10.5 linux_amd64)와
  `terraform fmt -check -recursive -diff`(exit 0)를 확인했다. init·validate는 이 환경에서 `registry.terraform.io`가 막혀 PR CI로 확인한다.
