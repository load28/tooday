# 검증 단계 — 빠지거나 바뀌면 CI가 실패한다

검증 워크플로의 모든 단계는 아래 둘 중 하나다. 검증 워크플로는 필터 없는 `pull_request`나 main의 모든 커밋에
도는 `push`로 도는 워크플로다(`test.yml`, `security.yml`, `secrets.yml`). 2027-01-02부터 PR에서는 `secrets.yml`만 돌고,
`test.yml`과 `security.yml`은 main에 머지된 뒤와 수동 실행 때 돈다([T427](../tasks/T427-skip-slow-pr-ci.md)).
[`scripts/ci/pr-check-steps.test.ts`](../../scripts/ci/pr-check-steps.test.ts)가 둘을 모두 비교하므로,
단계를 지우거나 다르게 돌게 바꾸면 "PR check steps" 단계가 실패하고 무엇을 고칠지 알려 준다.

| 단계 | 무엇과 비교하나 |
| --- | --- |
| scripts의 파일만 부르는 한 줄 — `bun test ./scripts/….test.ts …`, `bun scripts/ci/….ts <인자>`, `scripts/ci/….sh`. 키는 `name`·`run`과 `working-directory: .`뿐이다 | 디스크. scripts 아래 모든 테스트와, 다른 스크립트가 import하지 않는 `scripts/ci`의 모든 파일을 어느 단계든 불러야 한다. 단계가 부르는 파일은 모두 있어야 한다 |
| 그 밖의 모든 단계(액션, 도구 설치·실행, 여러 줄, `env`가 있는 단계) | [`.github/pr-tool-steps.yml`](../../.github/pr-tool-steps.yml). job마다 단계의 내용과 순서, `defaults`, 워크플로와 job이 주는 `env`의 이름이 같아야 한다 |

## 단계를 더하거나 고칠 때

- scripts에 테스트나 검사를 더하면 검증 워크플로에 한 줄 단계를 둔다. 표는 고치지 않는다.
- 도구를 직접 부르는 단계를 더하거나 바꾸면 `.github/pr-tool-steps.yml`에도 같은 단계를 같은 순서로 적는다.
  `uses`는 `@` 뒤 버전을 빼고 적는다. 그래서 액션 버전을 올리는 Dependabot PR은 표를 고치지 않아도 된다.
- 워크플로나 job의 `env`는 이름만 적는다. 그 값(도구 버전, sha256)을 바꿀 때는 표를 고치지 않는다.
  단계 안에 적은 버전(`setup-go`의 `go-version`, `terraform-config-inspect`)을 바꿀 때는 표도 함께 고친다.
  `env`를 `${{ fromJSON(…) }}`처럼 표현식 하나로 주면 이름을 읽을 수 없어 실패한다. 이름마다 나눠 적는다.
  이름을 보는 것은 `BUN_OPTIONS`나 `TF_CLI_ARGS_test`처럼 명령의 인자를 바꾸는 변수가 있어서다
  ([Bun](https://bun.sh/docs/runtime/environment-variables),
  [Terraform](https://developer.hashicorp.com/terraform/cli/config/environment-variables)).
- 검증 워크플로를 새로 만들면 표에 그 파일의 job을 모두 적고, 아래 두 단계를 둔다.
- 테스트만 쓰는 모듈은 `scripts/ci` 밖에 둔다. `scripts/ci`의 파일은 단계가 부르거나 다른 스크립트가 import해야 한다.

## 바깥 파일은 `fetch-pinned-file.ts`로 받는다

```yaml
- name: Download kustomize (pinned sha256)
  run: bun scripts/ci/fetch-pinned-file.ts "<주소>" "$KUSTOMIZE_SHA256" "$RUNNER_TEMP/kustomize.tar.gz"
```

단계에서 `curl`·`wget`·`tflint --init`으로 받지 않는다. `fetch-pinned-sources.test.ts`가 단계에 바로 적은 이 셋만 막는다.
`git clone`이나 스크립트 안의 `curl`은 리뷰에서 본다.
받는 규칙은 [`pinned-download.ts`](../../scripts/ci/pinned-download.ts) 한 곳에 있다.

- 다시 받는다: 답을 끝까지 받지 못한 것(연결 실패, 끊김, 30초 상한)과 HTTP 408·429·500·502·503·504.
  2초부터 두 배씩 64초까지 기다리며 처음을 포함해 일곱 번까지 받는다. 오류를 바로 답하는 장애는 약 2분까지 버틴다.
  답이 없으면 한 번에 30초가 더해져, 파일 하나가 실패하기까지 길어도 5분 36초다. job의 `timeout-minutes`는
  이 시간을 넣고도 남게 둔다. 먼저 잘리면 받지 못한 이유가 로그에 남지 않는다.
- 바로 실패한다: sha256이 다른 것과 404 같은 그 밖의 상태.

TFLint 플러그인도 이렇게 받는다. 그래서 CI는 attestation이 아니라 고정한 sha256을 본다. **버전을 올리며
attestation 확인을 건너뛰어도 CI는 초록이다.** 아래 순서로 확인하고, 1과 2의 로그나 실행 링크를 버전을 올리는
태스크 문서에 남긴다. 리뷰는 그 기록이 있는지 본다. 도구를 설치할 수 없는 환경에서는 CI 임시 실행으로 확인한다.

1. `deploy/terraform/.tflint.hcl`의 `version`을 올리고, 그 폴더에서 `tflint --init`을 돌린다. attestation이 맞아야 설치된다.
2. 릴리스의 `tflint-ruleset-opa_linux_amd64.zip`을 받아 안의 실행 파일이 1에서 설치한 것
   (`~/.tflint.d/plugins/github.com/terraform-linters/tflint-ruleset-opa/<버전>/`)과 같은 sha256인지 본다.
   리눅스 amd64가 아니면 실행 파일이 달라 견줄 수 없으므로 리눅스 amd64 컨테이너에서 한다.
3. `test.yml`의 `TFLINT_OPA_VERSION`과 zip의 sha256인 `TFLINT_OPA_SHA256`을 바꾼다. 1의 버전과 다르면 TFLint가
   `Plugin "opa" not found`로 실패한다.

## 두 검사는 검증 워크플로마다 돈다

```yaml
- name: PR workflow keys (fail-hiding keys)
  run: bun scripts/ci/check-pr-workflow-keys.ts .github/workflows

- name: PR check steps
  run: bun test ./scripts/ci/pr-check-steps.test.ts
```

"PR check steps"는 단계가 있고 그대로인지를, "PR workflow keys"는 `if`·`continue-on-error`처럼 실패를 숨기는 키가
없는지를 본다. 검사가 든 job이 없어지거나 건너뛰면 그 job 안의 검사는 스스로 알리지 못한다. GitHub은 조건 때문에
건너뛴 job을 성공으로 보고한다
([jobs.\<job_id\>.if](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions)).
그래서 두 검사를 모든 검증 워크플로에 함께 두어 한쪽이 빠져도 다른 쪽이 알리게 한다.

세는 워크플로는 필터 없는 `pull_request`나, main의 모든 커밋에 도는 `push`(`paths`·`paths-ignore`가 없고 `branches`가
없거나 main을 포함)로 도는 것이다. 지금은 `test.yml`, `security.yml`, `secrets.yml`이다. 그중 PR에서 도는 것은 `secrets.yml`
하나라서, 두 검사 단계를 지우는 PR은 PR에서는 `secrets.yml`이 잡고, `test.yml`·`security.yml`에서 지운 것은 main에 머지된
뒤에야 잡힌다([T427](../tasks/T427-skip-slow-pr-ci.md)).

## 보지 않는 것

- 같은 PR이 단계와 표를 함께 지우면 통과한다. 표의 차이를 리뷰에서 보게 하는 것까지가 이 검사의 몫이다.
  모든 검증 워크플로에서 두 검사를 모두 지우거나 두 검사가 든 job을 모두 건너뛰게 해도 알리지 못한다.
  이것을 막는 것은 GitHub의 필수 검사(저장소 설정)이고, 2026-12-22 현재 main에 켜져 있지 않다.
- 여러 단계가 부르는 파일이 그중 한 단계에서 빠지는 것(`utc-date.test.ts`, `pinned-download.test.ts`).
  다른 단계가 부르는 동안은 그 파일이 검증 워크플로에서 돈다.
- `push`·`schedule` 트리거, `permissions`, `concurrency`의 변경. `security.yml`의 `schedule`을 지우면 주간 감시가
  사라지지만 알리지 않는다. `secrets.yml`의 트리거와 `concurrency`는 `secret-scan.test.ts`가 본다.
- 처음부터 검증 워크플로가 아닌 새 워크플로(필터 있는 `pull_request`, `paths`가 있는 push, 수동·예약만)의 단계. 워크플로 파일이 늘어난 것은
  `check-pr-workflow-keys.test.ts`가 파일 이름과 수를 비교해 알린다.
- 워크플로 파일이 GitHub 문법에 맞지 않아 시작하지 못하는 경우.
- scripts의 파일만 부르는 단계의 인자와 순서. 각 검사의 테스트에 있는 CI 연결 테스트가 본다.
- 단계가 부르는 명령의 안쪽: `package.json`의 스크립트, `turbo.json`, `bunfig.toml`, `.tflint.hcl`, `biome.json`.
- `runs-on`, `timeout-minutes`, `services`와 `env`의 값.
- 다른 스크립트가 import하는 검사 파일이 단계에서 빠지는 것. 지금 그런 파일은 없다.
- scripts 바로 아래의 테스트가 아닌 파일(`local-cluster.sh` 등).
- 배포 워크플로(`images.yml`, `deploy-pages.yml`). 실패를 숨기는 키 검사도 이 둘만 이름으로 뺀다.
