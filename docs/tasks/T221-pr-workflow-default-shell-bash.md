# T221 — PR 검사 워크플로의 run 단계 기본 셸을 bash(-eo pipefail)로 고정하고 CI에서 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

T219는 PR 검사 워크플로에서 검사가 실패해도 통과하게 만드는 키를 막았다. 그런데 셸을 정하지 않은 run 단계는 파이프 중간 명령의 실패를
놓친다. T219 문서의 한계 절이 남긴 빈칸이고, 71회차 아키텍처 설계(70회차 다음 후보 2)가 이 태스크로 정했다.

근거 원문은 GitHub Docs(github/docs main, 2026-12-20)를 직접 열어 행 번호를 확인했다.

| 위치 | 원문 |
| --- | --- |
| `data/reusables/actions/supported-shells.md` 4행 | Linux·macOS에서 셸 미지정 → `bash -e {0}`. "Note that this runs a different command to when `bash` is specified explicitly." |
| 같은 파일 5행 | `shell: bash` → `bash --noprofile --norc -eo pipefail {0}` |
| `content/actions/reference/workflows-and-actions/workflow-syntax.md` 983행 | "When `shell: bash` is specified, `-o pipefail` is also applied to enforce early exit from pipelines that generate a non-zero exit status." |
| `data/reusables/actions/jobs/setting-default-values-for-jobs-defaults-run.md` 1행 | 워크플로 `defaults.run`은 "default `shell` and `working-directory` options for all `run` steps in a workflow". 식(contexts·expressions)은 쓸 수 없다 |
| `data/reusables/actions/defaults-override.md` 1행 | "When more than one default setting is defined with the same name, … uses the most specific default setting." — 아래 러너 소스대로 "same name"은 `run` 블록 단위로 읽어야 한다 |

job `defaults.run`이 워크플로 `defaults.run`을 키별로 합치지 않고 통째로 대체한다. actions/runner main(55f52e5) `src/Runner.Worker/JobExtension.cs`
279~291행: defaults 토큰마다 `run` 키가 있으면(대소문자 무시) `JobDefaults["run"]`을 새 사전으로 만들고 그 블록의 값만 채운다. `run`이 없는 블록은
건드리지 않는다(279~284행). CI 실측(이 PR 임시 커밋 a1320c6): terraform job은 `defaults.run`에 `working-directory`만 있어 단계 15개가 모두
`bash -e {0}`로 돌았고 pipefail이 off, `false | true` 단계가 통과했다(job 156056016960). 같은 실행의 checks·test·audit job은
`bash --noprofile --norc -e -o pipefail {0}`이었다.

pipefail이 없으면 파이프의 종료 상태는 마지막 명령의 상태다(bash `help set`의 pipefail 설명). 그래서 `bash -e`에서는 파이프 왼쪽 명령이
실패해도 오른쪽이 성공하면 단계가 통과한다.

지금 상태(main b3b4af3): `test.yml`·`security.yml`에는 워크플로·job·단계 어디에도 셸 설정이 없다(T219 검사가 job·단계 `shell`을 거부한다).
파이프는 `echo … | sha256sum -c -` 넷(test.yml 51·182·192행, security.yml 59행)이고 왼쪽 `echo`는 실패하지 않는다. 그래서 지금 숨겨진
실패는 없고, 이 변경으로 동작도 바뀌지 않는다. 앞으로 더할 파이프의 빈칸을 막는다.

## 작업 내용

목적 하나: PR 검사 워크플로의 모든 run 단계가 파이프 중간 실패에도 멈춘다.

1. `test.yml`·`security.yml` 최상위(`permissions` 다음)에 `defaults.run.shell: bash`를 둔다. `defaults.run` 블록이 없는 job의 run 단계에
   적용된다. terraform job은 자기 `defaults.run`(working-directory)이 워크플로 블록을 대체하므로 그 블록에도 `shell: bash`를 둔다.
2. `scripts/ci/check-pr-workflow-keys.ts`(T219)를 넓힌다. 검사할 워크플로를 고르는 기준은 T219 그대로다(`images.yml`·`deploy-pages.yml`은
   계속 검사하지 않는다).
   규칙은 하나다: **모든 `defaults.run` 블록에 `shell`이 정확히 `bash`.** 블록이 위 층 블록을 통째로 대체하기 때문이다.
   - 허용 목록: 워크플로 최상위에 `defaults`, 워크플로 `defaults`는 `run`, 워크플로 `defaults.run`은 `shell`만. job `defaults.run`은
     `working-directory`·`shell`.
   - 워크플로 블록은 필수다. 검사하는 워크플로마다 `defaults.run.shell`이 정확히 문자열 `bash`여야 하고, 없거나(`defaults`·`run`·`shell` 어느
     층이 없어도) 다른 값이면 오류 하나다.
   - job 블록은 있으면 `shell`이 정확히 `bash`여야 한다(`working-directory`만 있으면 오류). job `defaults`가 없거나 `defaults: {}`처럼 `run`이
     없으면 대체가 일어나지 않으므로 통과한다.
   - 값은 대소문자·공백을 그대로 비교한다. `shell: bash`면 위 원문의 `-eo pipefail` 명령이 된다. `bash {0}`·`bash -e {0}`은 pipefail이 없고,
     같은 효과를 내는 전체 명령 템플릿도 값을 한 가지로 고정하려고 거부한다. 빈 문자열은 러너가 버려(JobExtension.cs 289행
     `IsNullOrEmpty`) 셸이 정해지지 않고, `${{ … }}` 식은 실행 때 값이 정해져 검사가 알 수 없으므로 둘 다 거부한다. 워크플로·job 블록이
     같은 함수(`shellErrors`)를 쓴다.
   - `defaults`나 `defaults.run`이 객체가 아니면 값을 읽을 수 없으므로 형태 오류 하나만 낸다(셸 오류를 겹쳐 내지 않는다).
   - 단계 `shell`은 T219처럼 거부한다(값이 `bash`여도).
   - job용 defaults 검사를 허용 목록을 받는 `readDefaults` 하나로 바꿔 워크플로 defaults에도 쓴다(두 벌을 두지 않는다).

   기각한 안: job `defaults`를 금지하고 terraform job의 run 단계 9개에 `working-directory`를 붙이기 — 같은 줄이 9번 반복된다.
   - 통과 줄에 "run 단계 기본 셸이 bash다"를 더한다.

### 한계

- `run` 안의 `|| true`·`set +e`·`set +o pipefail`·`exit 0`은 셸을 파싱해야 해서 여전히 보지 않는다(T219 한계 그대로).
- 배포 워크플로(`images.yml`·`deploy-pages.yml`)는 T219 기준으로 검사 대상이 아니라 이번에 바꾸지 않는다. 다음 후보로 둔다.
- 셸을 찾는 위치는 러너의 PATH다. GitHub 호스트 러너(ubuntu-latest)에는 bash가 있다는 전제다.

## 완료 기준

- [x] 로컬: `bun test ./scripts/ci/` 전체 통과
- [x] 로컬 변이 20개가 모두 이 태스크의 테스트를 실패시킨다(작업 로그)
- [x] CI 임시 커밋: checks·terraform·security 한 job에서 `set -o`의 errexit·pipefail이 on이고 `false | true` 단계가 실패한다
- [x] CI: 되돌린 뒤 모든 job 초록

## 대화 기록

> **사용자**: 한 회차 하자

## 작업 로그

- 2026-12-20: github/docs main의 supported-shells.md·workflow-syntax.md·defaults 재사용 조각 두 개를 직접 열어 위 행 번호를 확인했다.
  두 워크플로에 `defaults.run.shell: bash`를 두고 검사·테스트를 넓혔다. 로컬 `bun test ./scripts/ci/` 554개 통과(이 파일 117개, 새 26개).
  저장소 디렉터리 검사 출력: "검사한 워크플로 2개(security.yml, test.yml)의 job 5개·단계 53개가 모두 허용 목록 안의 키만 쓰고 run 단계
  기본 셸이 bash다". 로컬 변이 17개 모두 실패: 셸 값 검사 삭제, 필수 아님(defaults 없으면 통과), 워크플로 defaults 검사 호출 삭제,
  대소문자·공백 무시, `bash`로 시작하면 통과, 배열 `[bash]` 통과, 워크플로 defaults.run에 working-directory 허용, 워크플로 defaults 다른 키 허용,
  최상위 defaults 거부 유지, job defaults.run·단계에 shell 허용, null defaults를 `{}`로, 형태 오류에 셸 오류 겹침, job defaults에 워크플로
  목록 사용, test.yml·security.yml의 defaults 삭제. 작업 환경에 도구를 설치하지 않았고 biome·typecheck는 CI에서 확인한다.
  변이 스크립트는 프로젝트 공유 폴더의 T221 작업 노트에 둔다.
- 2026-12-20: PR #233 CI 임시 커밋(7ff47f9, biome 줄 나눔 a1320c6)으로 job마다 `set -o`와 `false | true`를 실측했다. checks(156056017145, 단계 24개)·
  test(156056017278, 4개)·audit(156055941824, 4개) job은 모두 `bash --noprofile --norc -e -o pipefail {0}`, errexit·pipefail on, `false | true`
  단계 실패. terraform job(156056016960)은 15개 모두 `bash -e {0}`, pipefail off, `false | true` 통과. 원인을 러너 소스(JobExtension.cs 279~291행)에서
  확인해 설계 전제("같은 이름 설정만 덮는다")가 틀렸음을 아키텍처에 보고했고, 모든 `defaults.run` 블록에 `shell: bash`를 요구하는 안으로 정했다.
  임시 커밋은 되돌렸고(e9af919), T220(b551987)을 머지 커밋으로 받아 index를 T220 → T221 순서로 두었다.
- 2026-12-20: job `defaults.run`에 `shell` 허용과 필수 값 검사를 더하고 terraform job에 `shell: bash`를 두었다. 로컬 이 파일 134개 통과(새 43개).
  변이 20개 모두 실패(새로: job 블록 셸 필수 검사 없음, job `defaults: {}`도 오류, job defaults.run에 shell 거부(옛 목록), terraform job shell 삭제).
- 2026-12-20: 두 번째 임시 커밋(b1f1fec, biome 줄 나눔 2bed6ee)으로 다시 실측했다. terraform job(156065925994)은 단계 15개가 모두
  `bash --noprofile --norc -e -o pipefail {0}`, errexit·pipefail on, 작업 디렉터리는 그대로 `deploy/terraform`, `false | true` 단계 실패.
  checks job(156066295480)은 단계 26개가 같은 셸이고 `false | true` 단계 실패. 임시 단계를 되돌린 뒤(1163245) 모든 job 초록을 확인했다.
- 2026-12-20: 리뷰 권장 2건 반영. 잘못된 셸 값 표에 빈 문자열과 `${{ inputs.shell }}` 두 행을 더했다(워크플로·job 블록 모두, 리뷰 변이 2개가
  테스트를 통과하던 빈칸). 오류 문장 "shell: bash여야 -eo pipefail로 돈다"를 실제 범위대로 "shell: bash면 -eo pipefail로 돈다"로 고치고, 위 작업
  내용의 같은 문장도 고쳤다. 로컬 이 파일 138개 통과.
