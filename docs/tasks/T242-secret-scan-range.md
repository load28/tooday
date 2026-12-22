# T242 — 비밀값 검사가 모든 push를 그 커밋까지의 이력만으로 검사한다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: -

## 배경

`security.yml`의 `gitleaks detect --source .`는 범위를 주지 않아 `git log --all`을 돌린다(gitleaks v8.30.1 `sources/git.go`의 기본 인자 `--full-history --all --diff-filter=tuxdb`).
`actions/checkout`의 `fetch-depth: 0`은 모든 브랜치와 태그를 받으므로 남의 브랜치도 검사에 들어온다.

- 브랜치 하나의 비밀값이 모든 PR과 main push를 실패시킨다. 80회차에 임시 커밋의 예시 키가 다른 PR 둘을 막았다.
- PR 없이 브랜치에 push만 하면 그 push로는 검사가 돌지 않는다(`push: branches: [main]`). 막히는 사람은 남이고 올린 사람은 모른다.

82회차 아키텍처 설계가 정했다. 같은 회차의 T243(웹 500 로그)과 동시에 진행하고 T242가 먼저 머지된다.

## 작업 내용

목적 하나: 비밀값 검사가 도는 때와 보는 범위를 값을 올린 push에 맞춘다.

1. `.github/workflows/secrets.yml`(새): `security.yml`의 `secrets` job을 옮겼다. 모든 push와 PR은 `HEAD`(그 커밋까지의 이력), 매주 월요일과 수동 실행은 `--all`(모든 브랜치와 태그)을 본다.
   gitleaks에 앞서 같은 범위의 `git log`를 한 번 돌린다. gitleaks는 git이 실패해도 오류만 적고 종료 코드 0으로 끝나기 때문이다(작업 로그).
   검사 단계를 테스트보다 앞에 둔다. 도는 중인 검사를 취소하지 않도록 `concurrency`를 두지 않는다.
2. `.github/workflows/security.yml`: `secrets` job과 `GITLEAKS_*` env를 지웠다. 나머지 job과 트리거는 그대로다.
3. `.github/pr-tool-steps.yml`: 옮긴 job을 `secrets.yml` 아래에 적었다.
4. `scripts/ci/secret-scan.test.ts`(새): `secrets.yml`의 "Scan for secrets" 명령을 그대로 읽어 임시 저장소에서 돌린다. 임시 저장소는 push와 PR의 checkout 모양을 각각 만든다. 가짜 비밀값은 실행할 때 만들어 저장소에 남기지 않는다. 트리거, `concurrency`, 범위를 고르는 식도 본다.
5. `scripts/ci/check-pr-workflow-keys.test.ts`, `docs/conventions/ci-steps.md`, `docs/security/incident-response.md`: 워크플로가 셋이 된 것과 검사 범위를 맞췄다.

`--log-opts`를 주면 gitleaks가 붙이던 `--full-history --diff-filter=tuxdb`가 빠진다. 경로로 좁히지 않아 `--full-history`는 차이가 없고, `--diff-filter=tuxdb`가 빠지면 심볼릭 링크를 일반 파일로 바꾸며 넣은 줄까지 더 본다.

고르지 않은 대안:

- `security.yml`에 두고 PR과 main push만 `HEAD`로 좁히기: PR 없는 브랜치의 비밀값을 주간 검사까지 최대 7일 동안 모른다.
- `security.yml`의 `push` 필터만 없애기: 의존성 감사와 지원 기간 검사까지 모든 브랜치 push마다 돈다.
- push는 `before..after`, PR은 `base..HEAD`만 보기: 새 브랜치와 force-push의 `before`를 따로 다뤄야 하고, 범위가 비면 0건으로 통과한다.
- `.gitleaksignore`에 남의 브랜치의 지문을 넣기: 실패를 예외로 덮는다.

아키텍처 시안에서 고친 것:

- 시안은 git 오류 때 gitleaks의 종료 코드가 1이라고 봤지만 CI 실측은 0이었다. 그대로면 저장소 맨 위에 `HEAD`라는 파일을 두는 것만으로 `git log HEAD`가 "ambiguous argument"로 실패하고, 검사는 0건으로 초록이 된다. 전의 `--all`에는 없던 구멍이다.
  파일 이름을 막는 대신 `git log`를 먼저 돌려, 이유와 상관없이 git이 이력을 읽지 못하면 단계가 실패하게 했다.

### 한계

- 검사는 값이 이미 올라간 뒤에 돈다. 저장소가 공개이므로 회전이 답이다.
- 한 번 들어간 값은 회전한 뒤에도 그 브랜치와 PR을 실패하게 둔다. main에 들어간 값은 모든 push와 PR을 실패하게 한다.
- `[skip ci]`가 든 커밋, `GITHUB_TOKEN`으로 한 push, `secrets.yml`이 없는 옛 브랜치에 한 push에서는 검사가 돌지 않는다. 그 뒤에 검사가 도는 push나 PR이 없으면 주간 검사에서야 걸린다. 한 번에 브랜치 5,000개나 태그 3개를 넘게 올릴 때도 같다
  ([Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)).
- 머지 커밋에서만 들어온 줄(충돌을 풀며 넣은 값)은 보지 않는다. 전에도 그랬다.
- 주간 검사 전에 지운 브랜치는 주간 검사가 보지 못한다. 올릴 때 돈 검사가 전부다.
- 빨간 검사가 머지를 막지는 않는다. main에 필수 검사가 켜져 있지 않다([ci-steps.md](../conventions/ci-steps.md#보지-않는-것)).

## 완료 기준

- [ ] 내 커밋, 넣었다가 지운 값, main에 이미 있는 값은 `HEAD`와 `--all` 모두 실패한다
- [ ] 다른 브랜치나 태그에만 있는 값은 `HEAD`에서 통과하고 `--all`에서 실패한다
- [ ] 실패할 때도 로그에 비밀값 원문이 없다
- [ ] 범위, 트리거, 취소, 순서를 바꾼 변이가 CI를 실패시킨다(작업 로그)

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 이견 없이 바로 구현합니다.
>
> - **확인한 것:** 지금 검사가 모든 브랜치를 보는 이유(gitleaks 기본 옵션 `--all`)를 원문에서 확인했습니다. git 실측 스크립트 두 개도 다시 돌려 노트와 같은 결과를 얻었습니다.
> - **빠지는 틈:** push는 올린 커밋의 워크플로로, PR은 main과 합친 커밋의 워크플로로 돕니다. 그래서 머지 뒤에는 이미 열려 있던 PR도 새 검사를 받습니다.
> - **CI에서 잴 것:** gitleaks는 여기 없어서 가짜 값이 규칙에 걸리는지와 git 오류 때 실패하는지는 CI에서 실측합니다.

## 작업 로그

- 2026-12-22: PR 없이 브랜치에 push만 해 새 검사가 도는 것을 확인했다(실행 50995167617). 커밋 377개를 보고 비밀값 0건이다.
  같은 실행에서 가짜 비밀값 경우 32개가 모두 예상대로였고, 없는 범위를 주면 gitleaks가 종료 코드 0으로 끝나는 것을 찾았다.
