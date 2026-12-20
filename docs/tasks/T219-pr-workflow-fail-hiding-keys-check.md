# T219 — PR 검사 워크플로가 실패를 숨기는 키를 갖지 않는지 허용 목록으로 CI에서 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

CI의 모든 검사 단계는 "실패하면 PR 머지를 막는다"는 전제 위에 있다. 그런데 워크플로 파일의 키 하나로 검사가 실패해도 job·워크플로가
통과하거나, 검사 job이 건너뛰어 "성공"으로 보고되게 만들 수 있고, 지금 이것을 막는 검사가 없다. T217 리뷰(#229)가 남긴 제안이고,
70회차 아키텍처 설계(69회차 다음 후보 2)가 이 태스크로 정했다.

근거 원문은 GitHub Docs(github/docs 커밋 92b5c4d58ad6)를 직접 열어 행 번호를 확인했다.
`content/actions/reference/workflows-and-actions/workflow-syntax.md`:

| 키 | 위치 | 원문 |
| --- | --- | --- |
| `steps[*].continue-on-error` | 1082~1084행 | "Prevents a job from failing when a step fails." |
| `jobs.<job_id>.continue-on-error` | 1364~1368행 | "Prevents a workflow run from failing when a job fails." 1366행: matrix job마다 따로 적용된다 |
| `jobs.<job_id>.if` | 497~499행 | 재사용 조각 `data/reusables/actions/jobs/section-using-conditions-to-control-job-execution.md` 10행: 조건이 거짓이면 "the job will be marked as _skipped_" |
| `steps[*].if` | 635~637행 | 조건이 맞지 않으면 단계를 돌리지 않는다 |
| `jobs.<job_id>.needs` | 493~495행 | 재사용 조각 `section-using-jobs-in-a-workflow-needs.md` 1행: "If a job fails or is skipped, all jobs that need it are skipped" |
| `steps[*].shell`, `defaults.run.shell` | 903행, 983~984행, 411행, 587행 | `bash`·`sh`는 기본으로 `set -e`지만 "`bash {0}`" 같은 템플릿으로 셸 옵션을 직접 정할 수 있다 |
| `steps[*].background`·`wait`·`wait-all`·`cancel`·`parallel` | 1094~1209행 | 1100행: "If a background step fails, the job fails at the next `wait` or `wait-all`" — 단계 키가 계속 늘어난다 |
| `jobs.<job_id>.uses` | 1566행 | 재사용 워크플로를 job으로 부른다 — 그 job의 단계가 이 파일에 없다 |
| `jobs.<job_id>.strategy` | 1253행 | matrix로 job을 여러 개로 가른다 |

건너뛴 job이 성공으로 보고된다는 문장: 재사용 조각 `data/reusables/actions/workflows/skipped-job-status-checks-passing.md` 2행
"A job that is skipped will report its status as "Success". It will not prevent a pull request from merging, even if it is a required
check." (`content/pull-requests/reference/status-checks.md` 31행이 포함, 110행 `skipped` 결론도 같은 뜻).

GitHub가 단계 키를 계속 더하므로(background·wait·parallel) 위험한 키를 나열하는 거부 목록은 새 키를 놓친다. 그래서 지금 쓰는 키만
허용하고 나머지는 값과 상관없이 거부한다.

검사할 워크플로를 고르는 기준도 같은 이유로 기본 검사다. PR 커밋에 결과를 남기는 이벤트는 PR 이벤트 몇 개가 아니다.
`content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md`:

| 이벤트 | 위치 | 원문 |
| --- | --- | --- |
| `pull_request` | 520행 | `GITHUB_SHA` "Last merge commit on the `GITHUB_REF` branch", ref는 PR merge branch |
| `pull_request_review`·`pull_request_review_comment` | 664·702행 | `pull_request`와 같은 SHA·ref |
| `push` | 842·848행 | "Tip commit pushed to the ref", "This includes workflows that are not merged into the default branch" — 브랜치 필터가 없으면 PR 브랜치에 push할 때 돈다 |
| `schedule` | 1019·1024행 | "Last commit on default branch", "Scheduled workflows will only run on the default branch" |
| `workflow_dispatch` | 1132·1137행 | 사람이 브랜치를 골라 수동으로 실행한다 |

필수 검사는 모든 워크플로의 job 이름과 맞춰진다(`content/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches.md`
31행 "make sure that job names are unique across all workflows"). 그래서 모든 워크플로를 검사하고, `on`의 모든 트리거가 PR 커밋에서 자동으로
돌지 않는 것일 때만 뺀다. 새 이벤트가 생겨도 기본으로 검사된다. push 필터: `branches`와 `paths`·`paths-ignore`를 함께 쓰면 둘 다 맞을
때만 돈다(`data/reusables/actions/workflows/triggering-a-workflow-paths1.md` 11행). `branches`는 glob 패턴을 받는다(workflow-syntax.md 87행).

지금 상태(main 13dbe76, bun 1.4.5 `Bun.YAML`로 키 수집): pull_request로도 도는 워크플로는 `test.yml`·`security.yml`이다.

- 최상위: name, on, permissions, concurrency, env, jobs
- job: name, runs-on, timeout-minutes, env, services, defaults, steps (defaults는 terraform job의 `run.working-directory`뿐)
- 단계: name, uses, with, run, working-directory, env

`if`·`continue-on-error`·`needs`·`shell`·`strategy`는 없다. `images.yml`(job if·strategy·needs, 단계 id)과
`deploy-pages.yml`(needs·environment, 단계 id)은 `push.branches: [main]`(+paths)과 workflow_dispatch로만 돈다.
`Bun.YAML`은 `on`을 YAML 1.1 불리언이 아닌 문자열 키로 읽는다.

## 작업 내용

목적 하나: PR 커밋에서 도는 워크플로에서 검사 단계가 실패해도 통과하거나 건너뛰게 만드는 키를 CI에서 막는다.

### 검사 `scripts/ci/check-pr-workflow-keys.ts <워크플로 디렉터리>`

1. 디렉터리 바로 아래의 `.yml`·`.yaml` 파일을 이름순으로 읽는다(workflow-syntax.md 27행 "must have either a `.yml` or `.yaml`
   file extension", 29행 "You must store workflow files in the `.github/workflows` directory"). 다른 확장자는 읽지 않는다.
2. YAML 읽기는 `rendered-manifest.ts`의 `readResources`를 쓴다(`rendered-manifest.test.ts`의 "YAML 읽기는 한 곳" 규칙). 객체 문서가
   정확히 하나가 아니거나 YAML로 읽을 수 없으면, 검사에서 뺄 워크플로인지 판단할 수 없으므로 파일마다 오류다.
3. 모든 워크플로를 검사한다. `on`(문자열·배열·객체)의 트리거가 하나 이상이고 모두 아래 예외 목록(코드 한 곳
   `triggersOffPullRequestCommits`, 이벤트 이름을 `Map`으로 찾는다)에 맞을 때만 뺀다. 검사한 워크플로가 하나도 없으면 오류다.

   | 이벤트 | 예외 조건 | 근거 |
   | --- | --- | --- |
   | `schedule` | 항상 | 기본 브랜치에서만 돈다(events 1024행) |
   | `workflow_dispatch` | 항상 | 사람이 브랜치를 골라 수동으로 실행한다(events 1137행). 한계 참조 |
   | `push` | 필터 키가 `branches`·`paths`·`paths-ignore`뿐이고, `branches`가 비지 않은 배열이며 원소가 모두 정확히 `main` | 기본 브랜치 push만 돈다. 문자열 `on: push`·`push: null`·`[push]`·패턴·`branches-ignore`·`tags`·`paths`만은 검사 |

   그 밖의 이벤트(`pull_request`, `pull_request_target`, `merge_group`, `pull_request_review`, 모르는 이벤트)가 하나라도 있으면 검사한다.
4. 허용 목록(코드 한 곳 `allowedKeys`):

   | 층 | 허용 키 |
   | --- | --- |
   | 워크플로 최상위 | name, on, permissions, concurrency, env, jobs |
   | job | name, runs-on, timeout-minutes, env, services, defaults, steps |
   | job `defaults` | run |
   | job `defaults.run` | working-directory |
   | 단계 | name, uses, with, run, working-directory, env |

   밖의 키는 값과 무관하게 거부한다(`continue-on-error: false`도). 키는 대소문자까지 정확히 비교한다. 비교는 `argocd-application.ts`의
   `unexpectedKeys`·`widen`을 재사용한다.
5. 알려진 위험 키는 오류 문장에 이유를 붙인다(코드 한 곳 `failHidingReasons`): continue-on-error, if, needs, shell, background,
   uses(job), strategy. 나머지는 기본 이유다. 이유를 `Map`으로 찾아 `constructor` 같은 키가 `Object` 원형의 값을 꺼내지 않는다.
6. 형태 오류: jobs가 객체가 아님, job이 객체가 아님, steps가 배열이 아님, 단계가 객체가 아님, defaults·defaults.run이 객체가 아님.
7. 오류는 모아서 한 번에 `::error file=<워크플로 경로>::<위치>: <키>가 있다 — <이유>. 검사를 넓히는 변경이 먼저 필요하다`로 낸다.
   위치는 `워크플로`, `jobs.<job>`, `jobs.<job>.defaults.run`, `jobs.<job>.steps[<0부터 번호>](<name 또는 uses>)`다.
   통과하면 검사한 워크플로 이름과 job·단계 수, 예외로 뺀 워크플로 이름을 따로 출력한다.

### CI 배선

`test.yml` checks job의 `Dockerfile base images (Dependabot)` 단계 바로 뒤(Install dependencies 앞)에 둔다. bun 내장 기능만 써서
의존성 설치가 필요 없다. 같은 회차 T218의 단계(렌더 검사 뒤)와 자리가 떨어져 있다.

- `PR workflow keys tests`: `bun test ./scripts/ci/check-pr-workflow-keys.test.ts`
- `PR workflow keys (fail-hiding keys)`: `bun scripts/ci/check-pr-workflow-keys.ts .github/workflows`

테스트 파일의 구조 테스트가 고정한다: 검사 단계는 하나이고 인자가 `.github/workflows`, 테스트 단계가 그 앞, 저장소 디렉터리로 돌리면
통과하고 `security.yml`·`test.yml`을 검사하며 `deploy-pages.yml`·`images.yml`만 뺀다. 새 두 단계도 name·run만 써서 이 검사를 통과한다.

### 한계

- `run` 안의 `|| true`·`set +e`·`exit 0`은 셸을 파싱해야 해서 보지 않는다. 기본 셸은 `bash -e`라 pipefail이 없다(supported-shells.md
  4행 unspecified, 5행 `bash`). 지금 파이프는 `echo … | sha256sum -c -` 셋이고 왼쪽 `echo`는 실패하지 않는다. 다음 후보로 둔다.
- 저장소 설정(브랜치 보호·룰셋의 필수 검사 목록)은 코드 밖이다. `on`의 paths·branches 필터는 워크플로를 돌지 않게 하지만, 필수 검사는
  대기로 남아 머지를 막는다(성공이 아니다). concurrency 취소는 취소 결과로 남는다. 둘 다 보지 않는다.
- 단계가 부르는 액션(`uses`)의 내부 동작과 `with` 입력은 보지 않는다. 예외 판정에 쓰는 push 필터 밖의 on·permissions·concurrency·
  env·services 안쪽 값도 보지 않는다.
- `workflow_dispatch`만 있는 워크플로는 빼므로, 사람이 PR 브랜치를 골라 수동 실행하면 그 결과가 PR 커밋에 남는다. 파일 설정이 PR 검사
  결과를 자동으로 바꾸지는 않는다.
- 기본 브랜치 이름이 `main`이라는 것은 저장소 설정(코드 밖)을 전제로 한다. 기본 브랜치를 바꾸면 예외 조건을 함께 바꿔야 한다.
- `.github/workflows` 하위 디렉터리의 파일은 읽지 않는다. GitHub가 하위 디렉터리 파일을 워크플로로 쓰는지 공식 문서 문장이 없다.

## 완료 기준

- [x] 로컬: `bun test ./scripts/ci/` 전체 통과(기존 테스트 무수정), 새 테스트 91개
- [x] 로컬 변이 41개가 모두 새 테스트를 실패시킨다(작업 로그)
- [x] CI: 모든 job 초록, 새 검사 단계가 main 워크플로에서 통과
- [x] CI 임시 커밋: (a) test.yml Typecheck 단계 `continue-on-error: true` (b) test.yml test job `if: false`
  (c) security.yml audit 단계 `shell: bash {0}` → 새 검사 단계만 실패하고 오류 셋. 되돌린 뒤 최종 diff의 워크플로 변경은 새 두 단계뿐

## 대화 기록

> **사용자**: 두 회차 진행하자

## 작업 로그

- 2026-12-20: GitHub Docs 92b5c4d58ad6의 workflow-syntax.md와 재사용 조각(skipped-job-status-checks-passing, section-using-conditions-to-control-job-execution,
  section-using-jobs-in-a-workflow-needs, supported-shells)과 status-checks.md를 직접 열어 위 행 번호를 확인했다. 검사·테스트·CI 단계를 더했다.
  로컬 `bun test ./scripts/ci/` 439개 통과(새 63개). 새 두 CI 단계를 넣기 전 저장소 디렉터리에서 "PR 검사 워크플로 2개(security.yml, test.yml)의
  job 5개·단계 49개가 모두 허용 목록 안의 키만 쓴다"(두 단계를 넣은 뒤 CI에서는 51개). 로컬 변이 30개 모두 실패: 단계·job·워크플로·defaults·defaults.run 허용 목록 검사 삭제, 허용 목록을 위험 키
  거부 목록으로, 키 소문자 비교, 이유를 일반 객체로 찾기(constructor), on 문자열·배열 무시, 이벤트 세 행 하나씩 삭제, `.yaml` 무시,
  첫 워크플로·job·단계만, job·단계·jobs·steps 형태 검사 삭제, 문서 둘 이상 허용, 읽기 오류 무시, 대상 0개 통과, 첫 오류에서 멈춤,
  구조(검사 단계 삭제·테스트 단계 삭제·순서 뒤집기·인자 변경). 작업 환경에 도구를 설치하지 않았고 biome·typecheck는 CI에서 확인한다.
  변이 스크립트는 프로젝트 공유 폴더의 T219 작업 노트에 둔다.
- 2026-12-20: PR #231 CI. biome 포매터가 테스트 표의 긴 행을 나누라고 해서 고쳤다(`${{ }}` 문자열의 noTemplateCurlyInString은 경고이고,
  GitHub 식을 그대로 적은 값이라 둔다 — T213 테스트에도 같은 경고가 있다). 그 뒤 모든 job 초록이고 새 검사 단계가
  "PR 검사 워크플로 2개(security.yml, test.yml)의 job 5개·단계 51개가 모두 허용 목록 안의 키만 쓴다"를 출력했다.
  https://github.com/load28/tooday/actions/runs/50564603405/job/156022704701
  임시 커밋 하나에 (a) test.yml Typecheck 단계 `continue-on-error: true` (b) test.yml test job `if: false`
  (c) security.yml audit 단계 `shell: bash {0}`를 넣고, 검사 단계의 출력을 보려고 새 테스트 단계에도 `continue-on-error: true`를 넣었다.
  - checks job: 새 테스트 단계에서 저장소 디렉터리 통과 테스트 둘이 실패했고(continue-on-error로 계속 감), 새 검사 단계가 오류 넷으로
    실패했다 — audit 단계 shell, 새 테스트 단계 continue-on-error, Typecheck 단계 continue-on-error, test job if.
    https://github.com/load28/tooday/actions/runs/50564865860/job/156023481041
  - test job은 `if: false`로 건너뛰었고 결론이 skipped다. 필수 검사에서는 성공으로 보고되는 결과다(이 검사의 근거 실측).
    https://github.com/load28/tooday/actions/runs/50564865860/job/156023482071
  - audit job은 `shell: bash {0}`로도 통과했다. 지금은 실패할 명령이 없어 결과가 같지만, 이 키는 -e 없이 돌게 한다.
    https://github.com/load28/tooday/actions/runs/50564865863/job/156023458381
  되돌림 커밋으로 워크플로를 임시 커밋 앞 상태로 돌렸다(그 커밋 대비 diff 없음). 최종 diff의 워크플로 변경은 test.yml의 새 두 단계뿐이다.
  임시·되돌림 커밋은 squash 머지로 사라진다.
- 2026-12-20: 리뷰 반영(#231 리뷰 필수 1, 아키텍처 결정). 이벤트 셋을 나열해 대상을 고르면 필터 없는 `push`나 `pull_request_review`
  워크플로에 `if: false`를 넣어도 통과했다(리뷰 실측). 대상 선정을 뒤집어 모든 워크플로를 검사하고, 트리거가 모두 예외 목록(schedule,
  workflow_dispatch, main만 push)에 맞을 때만 뺀다. 근거를 events-that-trigger-workflows.md·about-protected-branches.md·paths1 재사용 조각으로
  바꾸고(원문 직접 확인), 한계에 workflow_dispatch 수동 실행과 기본 브랜치 `main` 전제를 적었다. 권장 2건: biome 경고를 내던 두 행 중
  `'${{ always() }}'`를 `'always()'`로 바꾸고(`if`는 `${{ }}`를 생략할 수 있다 — `data/reusables/actions/expression-syntax-if.md` 1행)
  `continue-on-error` 식 행은 뺐다(검사가 키만 보고, true·false 행이 값 무관을 고정한다). 첫 작업 로그의 단계 수에 시점을 적었다.
  테스트 추가: 리뷰 실측 두 행(저장소 test.yml 옆의 필터 없는 push, pull_request_review), 검사 대상 트리거 23행(push 변형 — [main, release/*],
  [main, dev], [ma*], [!main], [Main], [], 문자열 main, tags, branches-ignore, paths만, null, 문자열·배열 형태 — 와 review·issues·on 없음),
  예외 9행(main push + paths·paths-ignore, schedule, workflow_dispatch 문자열·객체, 배열, 셋 모두 — if·continue-on-error가 있어도 통과).
  로컬 `bun test ./scripts/ci/` 467개 통과(새 91개). 변이 41개 모두 실패(새로: 예외 행 셋 하나씩 삭제, branches 비교를 some·includes·
  소문자로, 필터 키 검사 삭제, 빈 branches 허용, 문자열 branches 허용, 필터 없는 push 예외, 트리거 하나만 예외여도 예외, 트리거 없음 예외,
  on 문자열·배열·객체 무시, 예외 표시 누락).
