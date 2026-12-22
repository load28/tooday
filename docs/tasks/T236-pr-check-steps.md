# T236 — PR마다 도는 검사 단계가 빠지거나 다르게 바뀌면 CI가 실패한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

main 325cf8f의 PR 검사는 `test.yml`의 job 셋과 `security.yml`의 job 넷에 있다. 그 단계가 있고 그대로인지는 검사마다 붙은 연결 테스트가 일부만 봤다.
취약점 검사(`bun audit`), 비밀값 검사(gitleaks), Biome, 의존 규칙, BFF 테스트는 단계를 지우거나 `|| true`를 붙여도 CI가 초록이었다.
78회차 T234·T235의 리뷰가 "Typecheck"와 `terraform test` 단계에서 같은 빈칸을 찾아 두 단계만 통째로 비교하게 했다. 이 태스크는 그것을 모든 단계로 넓힌다.
79회차 아키텍처 설계가 정했다. 같은 회차의 T237(이미지 다이제스트 고정)과 동시에 진행하고 T236이 먼저 머지된다.

`bun test ./있는.test.ts ./없는.test.ts`는 종료 코드 0으로 끝난다(bun 1.4.5 실측). 여러 파일을 부르는 단계에서는 테스트 파일의 이름만 바꿔도 조용히 빠진다.

## 작업 내용

목적 하나: PR마다 도는 검사 단계가 빠지거나 다르게 돌게 바뀌면 CI가 실패하고, 무엇을 고칠지 알려 준다.

1. `.github/pr-tool-steps.yml`(새): 지금 워크플로에서 scripts의 파일만 부르는 한 줄 단계를 뺀 나머지를 job마다 순서대로 옮긴 표.
2. `scripts/ci/pr-check-steps.test.ts`(새): scripts의 파일만 부르는 한 줄 단계는 디스크의 파일 목록과, 그 밖의 모든 단계는 표와 비교한다. 모든 단계가 둘 중 하나에 들어가므로 알려 주지 않는 종류의 단계가 없다.
3. `test.yml` checks job과 `security.yml` audit job에 "PR check steps" 단계를 두었다. audit job에는 "PR workflow keys" 단계도 두었다.
4. `scripts/typecheck.test.ts`의 "CI 연결" 테스트와 `scripts/ci/check-helm-charts.test.ts`의 `terraform test` 단계 비교를 지웠다. 새 표가 같은 변이를 모두 잡는다(작업 로그).
5. `docs/conventions/ci-steps.md`(새)와 `CLAUDE.md` 인덱스 한 줄. 단계를 더하거나 고칠 때 할 일과 이 검사가 보지 않는 것을 적었다.

기존 단계의 내용과 순서는 바꾸지 않았다.

아키텍처 시안에서 고친 것:

- **`check-pr-workflow-keys.ts`도 두 워크플로에서 돌린다.** 시안대로면 `test.yml` checks job에 `if: false`나 `continue-on-error: true`를 붙였을 때 CI가 초록이다. 그 키를 막는 검사가 바로 그 job에서만 돌고, 새 테스트는 job의 조건을 보지 않기 때문이다.
  GitHub은 건너뛴 job을 성공으로 보고한다("A job that is skipped will report its status as "Success".", github/docs `control-jobs-with-conditions.md`). 새 테스트가 두 검사 모두 PR 워크플로마다 있는지 본다. 스크립트 자체는 고치지 않았다.
- `on: pull_request`와 `on: [pull_request]`로 적은 워크플로도 센다. 필터가 없는 것은 같다.
- `scripts/ci`의 파일을 scripts 바로 아래 스크립트가 import해도 쓰는 것으로 본다. 시안은 `scripts/ci` 안의 import만 봤다.

고르지 않은 대안:

- 워크플로 전체를 한 번 더 적기: 우리 스크립트 단계까지 두 번 적게 된다. 그 단계는 디스크의 파일이 이미 기준이다.
- 도구 검사 단계만 골라 적기: 새 도구 단계를 더하고 표에 적지 않은 것을 알려 주지 못한다.
- `run`에서 `|| true` 같은 글자를 금지하기: 셸을 정규식으로 읽게 되고 단계 삭제·옵션·폴더는 막지 못한다.
- 새 테스트가 job의 `if`·`continue-on-error`까지 보기: 허용할 키를 두 곳에 적게 된다. 이미 있는 검사를 두 워크플로에서 돌리면 된다.
- 표를 snapshot 파일로 만들기: 갱신 명령 하나로 덮여 의도한 변경인지 사람이 읽지 않게 된다.

### 리뷰 반영

- R1(리뷰): 워크플로나 job의 `env`를 `${{ fromJSON(…) }}` 한 줄로 주면 이름 목록이 비어, 더한 `BUN_OPTIONS`를 알리지 못했다. 객체가 아닌 `env`는 그 값을 그대로 표와 비교하게 하고 테스트로 고정했다.
  같은 방식으로 버려지는 값이 더 있는지 보려고 `on`·`env`·`defaults`·`jobs`·job·`steps`·단계와 그 안의 키를 표현식·null·목록·숫자로 바꿨다. 놓친 것은 `env`뿐이었다. 나머지는 표와 다르거나 "PR workflow keys"가 거부한다.
- R2(리뷰): PR 설명의 "도구 버전 변경은 표를 고치지 않아도 됩니다"를 워크플로와 job의 `env`에 둔 버전으로 좁혔다. `ci-steps.md`에는 단계 안에 적은 버전은 표도 고친다고 적었다.
- S1(리뷰): `.github/workflows`에서 `.yml`과 `.yaml`만 읽는다. GitHub이 워크플로로 읽는 확장자다.
- S2(리뷰)와 아키텍처 대조 S1: 한계 셋을 `ci-steps.md`에 더했다.

보지 않는 것은 [ci-steps.md](../conventions/ci-steps.md#보지-않는-것)에 적었다.

## 완료 기준

- [x] 단계 삭제, 폴더, 옵션, `|| true`, 조건, 순서, job·워크플로 삭제, 이 테스트를 부르는 단계의 삭제가 모두 CI를 실패시킨다(작업 로그)
- [x] 액션 버전과 `env` 값만 바꾸는 것, 새 검사와 한 줄 단계를 함께 더하는 것은 표를 고치지 않고 통과한다
- [x] 지운 두 비교가 막던 변이를 새 테스트가 잡는다

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계에 동의하고 바로 구현합니다. 빈칸 하나를 찾아 함께 막겠습니다.
>
> - **확인한 것:** 노트의 변이 986개는 시안에서 모두 실패했고, 통과해야 하는 변경 19개는 모두 통과했습니다.
> - **빈칸:** test.yml의 checks job에 `if: false`나 `continue-on-error: true`를 붙이면 CI가 조용히 통과합니다. 이 키를 잡는 `check-pr-workflow-keys.ts`가 바로 그 job에서만 돌고, 시안의 테스트는 job의 조건을 보지 않습니다. 시안에 직접 넣어 확인했습니다.
> - **막는 방법:** `check-pr-workflow-keys.ts`도 Security에서 함께 돌립니다. 새 테스트는 두 검사가 PR 워크플로마다 도는지 봅니다. 그 스크립트 자체는 고치지 않습니다.
> - **작게 고칠 것 둘:** `on: pull_request`나 `on: [pull_request]`로 적은 워크플로도 셉니다. scripts/ci의 파일을 scripts 바로 아래 스크립트가 import해도 쓰는 것으로 봅니다.

> **Claude(코디네이터, 리뷰 전달)**: #253 리뷰 결과를 전합니다. 필수 2건, 권장 2건이며 근거와 재현 방법은 리뷰의 PR 코멘트에 있습니다.
>
> R1(필수): 워크플로나 job의 env를 ${{ fromJSON(...) }} 한 줄로 주면 새 검사가 비교하지 않고 통과합니다. BUN_OPTIONS로 테스트 일부만 돌게 해도 두 검사가 모두 초록이라고 합니다. 리뷰의 방향은 객체가 아닌 env도 비교에 남기고 테스트로 고정하는 것입니다. 표현식 한 가지만 막지 말고, 비교 대상 값이 기대한 형태가 아니면 언제나 드러나는 구조인지 봐 주세요. env 말고 같은 방식으로 버려지는 값(defaults, steps, with 등)이 있는지도 확인해 주세요.
>
> R2(필수): PR 설명의 "도구 버전 변경은 표를 고치지 않아도 됩니다"가 사실보다 넓습니다. Go와 terraform-config-inspect 버전은 표도 함께 고쳐야 통과합니다.
>
> S1(권장): .github/workflows에 README.md 같은 파일을 두면 파일 이름 없이 YAML 오류로 실패합니다. GitHub이 워크플로로 읽는 .yml과 .yaml만 읽으면 된다고 합니다.
>
> S2(권장): "보지 않는 것"에 세 가지를 더 적습니다. 여러 단계가 부르는 파일이 한 곳에서 빠지는 경우, push·schedule·permissions·concurrency 변경, 그리고 이미 준비하신 아키텍처 S1입니다. [중략]

## 작업 로그

- 2026-12-22: 변이 1,235개가 모두 CI를 실패시키고, 통과해야 하는 변경 21개는 모두 통과했다. 변이마다 건너뛰거나 실패가 숨는 job과 단계를 빼고 남은 두 검사만 돌려, 자기 단계나 job이 사라진 경우까지 쟀다.
  지운 두 비교의 변이(Typecheck 단계의 폴더·명령·위치, `terraform test`의 `-filter`·폴더·명령)가 들어 있다.
- 2026-12-22: 테스트의 판정을 반만 고친 변이 12개가 모두 테스트를 실패시켰다.
  저장소와 비교하는 단언 자체를 느슨하게 한 변이 6개는 저장소가 정상이라 통과한다. 그 단언이 하는 일은 위의 워크플로 변이로 쟀다.
- 2026-12-22: scripts의 스크립트를 부르는 단계의 인자를 하나씩 다른 값으로 바꾼 변이 36개를 연결 테스트와 새 테스트가 모두 잡았다.
- 2026-12-22: CI에서 임시 커밋 셋으로 쟀다. 이 환경에서는 `workflow_dispatch`를 부를 수 없어(403) 초안 PR #253에서 돌리고 되돌렸다.

  | 임시 변경 | 실패한 단계 |
  | --- | --- |
  | `test.yml` checks job에 `if: false` | Security의 "PR workflow keys"(실행 50954495543). checks job은 건너뛰었다 |
  | `security.yml`의 "Scan for secrets" 삭제 | Test와 Security의 "PR check steps"(50954686848, 50954686569). 오류에 표 파일과 빠진 단계가 나온다 |
  | `test.yml` checks job 삭제 | Security의 "PR check steps"(50954842935) |
- 2026-12-22: 리뷰 반영. 값의 모양을 바꾼 변이를 더해 2,976개가 모두 CI를 실패시키고, 통과해야 하는 변경 22개는 모두 통과했다. 고치기 전 코드로 돌리면 `env`의 모양을 바꾼 20개와 `README.md`를 둔 1개가 예상과 다르다.
  판정을 반만 고친 변이는 객체가 아닌 `env`를 버리는 것을 더해 13개가 모두 테스트를 실패시켰다.
