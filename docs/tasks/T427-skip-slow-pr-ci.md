# T427 — PR에서는 비밀값 검사만 돌리고 나머지 CI는 main과 수동 실행으로 옮긴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

개발 중에는 PR마다 도는 CI(테스트 6분, iOS 7~9분, Android 9분 안팎)가 커밋마다 다시 돌아 머지를 늦췄다.
main을 받는 커밋 하나에도 전부 다시 돈다. 사용자는 로컬에서 검사해 문제가 없으면 PR 단위 CI를 당분간 건너뛰기로 했다.
CI 자체는 없애지 않고, 검사 절차상 필요하면 PR에 다시 넣는다.

CI 설정을 지키는 검사 둘이 "PR에서 도는 워크플로"를 트리거로 가렸다.

- `scripts/ci/check-pr-workflow-keys.ts`는 예약·수동 실행·main push로만 도는 워크플로를 검사하지 않았다.
  PR 트리거를 빼면 `test.yml`, `security.yml`, `native.yml`, `native-android.yml`이 검사에서 빠진다.
  배포 워크플로(`images.yml`, `deploy-pages.yml`)와 트리거로는 구별되지 않는다(둘 다 main push·paths·workflow_dispatch).
- `scripts/ci/pr-check-steps.test.ts`는 필터 없는 `pull_request`로 도는 워크플로만 보고 "scripts의 모든 테스트를 부른다"를
  확인했다. PR 트리거를 빼면 `secrets.yml`만 남아 실패한다.

## 작업 내용

- 트리거: `test.yml`, `security.yml`에서 `pull_request`를 뺀다(main push, 수동, 예약은 그대로).
  `native.yml`, `native-android.yml`에서 `pull_request`를 빼고 `workflow_dispatch`를 더한다. `secrets.yml`은 그대로 PR에서 돈다.
- `check-pr-workflow-keys.ts`: 트리거로 면제하던 규칙을 지우고, 배포 워크플로 두 개를 이름과 까닭으로 적은 목록만 면제한다.
  새 워크플로는 기본으로 검사를 받는다.
- `pr-check-steps.test.ts`: 검증 워크플로를 "필터 없는 `pull_request`나 main의 모든 커밋에 도는 `push`"로 정한다.
  `test.yml`, `security.yml`, `secrets.yml`이 그대로 들어가 표(`.github/pr-tool-steps.yml`)는 바뀌지 않는다.
- 지침(`docs/claude-code-workflow.md` "검사와 CI"): 로컬 검사 목록, 로컬에서 검사할 수 없는 곳을 바꾼 PR은 머지 전
  `gh workflow run <워크플로> --ref <브랜치>`, 머지 조건, main CI가 빨가면 먼저 고친다. 리뷰어와 `/round`도 맞춘다.
- `docs/conventions/ci-steps.md`, `docs/operations/deployment.md`의 "PR마다" 문장을 고친다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 워크플로를 지우기 | 사용자가 CI 자체는 남기기로 했다. main 머지 뒤 검사와 수동 실행에 쓴다 |
| `types: [ready_for_review]`나 라벨로 PR에서만 켜기 | 라벨은 `if`가 필요해 실패를 숨기는 키 검사가 막는다. draft 흐름은 PR마다 상태를 바꿔야 한다 |
| 검사 면제를 트리거로 계속 가리기 | 검증 워크플로와 배포 워크플로가 트리거로 구별되지 않는다. 새 워크플로가 조용히 빠진다 |
| 커밋 메시지 `[skip ci]` | 비밀값 검사까지 건너뛴다 |

## 완료 기준

- [x] `bun test ./scripts/ci/check-pr-workflow-keys.test.ts ./scripts/ci/pr-check-steps.test.ts` 통과
- [x] `bun scripts/ci/check-pr-workflow-keys.ts .github/workflows`가 워크플로 5개를 검사하고 배포 둘만 뺀다
- [x] 이 PR은 `.github/**`와 `scripts/ci/**`를 바꾸므로 브랜치에서 `test.yml`을 수동으로 돌려 초록을 본다(run 53165206825, job 4개 success)
- [x] PR에서 `secrets.yml`만 돈다(PR #448의 검사: 비밀값 검사 push·pull_request 둘)

## 대화 기록

> **사용자**(2027-01-02): 이렇게 하는 이유는 서브에이전트를 쓰니깐 매번 기존 문서를 계속 새롭게 컨텍스트에 반복적으로 넣느라 토큰이 낭비되고 있어서 이렇게 진행한다 그리고 지금 피알에 ci가 돌리는데 오래걸리는데 그 돌리는것을 로컬에서 테스트해서 문제없다면 피알 단위의 ci는 스킵하자. 그렇다고 ci 자체를 없앨필요는 없고 당분간 스킵하는 형태로 가자. 대신 만약 검사절차와 그외의 필요성으로 ci를 넣는 판단이 필요하다면 넣어야한다. 지금은 개발중이라 반복적인 ci 때문에 피알이 머지되는것이 느려지는것을 막고싶은것이다 .
>
> **Claude**: 알겠습니다. PR 단위 CI는 당분간 건너뛰고, 로컬 검사로 대신하는 PR(T427)을 따로 만들겠습니다. [중략] PR에 남기는 CI: 비밀값 유출 검사 하나입니다. [중략] 배포 설정, CI 설정, 배포 검사 스크립트, Dockerfile을 바꾼 PR은 로컬에 도구가 없어 검사할 수 없습니다. 이런 PR은 머지 전에 CI를 수동으로 돌립니다.
>
> **사용자**(2027-01-02): 방금 또 ci가 다시 돌았는데 커밋해서 다시 돔 이거 다시 ci 확인할필요없음 걍 머지해
>
> **Claude**: [중략] T427은 예상보다 손볼 곳이 큽니다. [중략] 검사 대상 워크플로를 명시적으로 선언하는 방식으로 바꾸겠습니다.
>
> **사용자**(2027-01-02): 응 그렇게 진행해

## 작업 로그

- 2027-01-02: 트리거, 두 검사, 지침·규칙·운영 문서를 고쳤다. 두 테스트 파일 166개 통과.
  변이: 면제를 소문자로 비교(1개 실패), 면제 없음(7개 실패), 이름 앞부분으로 면제(2개 실패) — 모두 잡혔다.
- 2027-01-02: 로컬 검사 결과. `bun run check --diagnostic-level=error` 오류 0, `bun run typecheck` 통과, `bun run lint:deps` 위반 0,
  `bun test ./scripts/ci/check-pr-workflow-keys.test.ts ./scripts/ci/pr-check-steps.test.ts` 통과. `secret-scan.test.ts`는 로컬에
  gitleaks가 없어 실패한다(이 PR 전과 같다. CI의 `secrets.yml`이 돌린다).
- 2027-01-02: 리뷰(#issuecomment-8285590126) 반영. R1 단독 `pull_request` 판정 고정, R2 ci-steps.md·CLAUDE.md 문장,
  R3 이 문서의 로컬 검사 결과와 완료 기준. S1 문자열 `push`·`[push]` 고정, S2 tags·tags-ignore·branches-ignore가 있는 push는
  검증이 아니다, S3 어느 워크플로를 수동으로 돌리는지와 배포 워크플로는 브랜치에서 돌리지 않음, S4 Dependabot PR,
  S5 테스트 제목, S6 브리지 계약 경로.
