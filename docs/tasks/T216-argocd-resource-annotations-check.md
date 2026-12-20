# T216 — 렌더한 리소스의 Argo CD·Helm 주석을 허용 목록으로 CI에서 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

T209(BFF 종료 예산)·T211(ALB 요청 검증)은 CI가 렌더한 production 매니페스트를 "Argo CD가 적용하는 값"으로 보고 검사한다.
T212는 Argo CD가 같은 렌더를 요청하는지, T214는 Application 동기화 설정이 그 렌더를 적용하고 드리프트·Git에서 지운 리소스를 되돌리는지를 고정했다.
남은 층은 렌더한 **리소스 쪽 주석**이다. 주석 하나로 리소스가 일반 적용·비교·정리에서 빠지므로(아래 근거 표), T214가 deployment.md에 "확인하지 않는다"로 남긴 항목이다.

### 근거 (Argo CD v3.2.1, gitops-engine 13d5172 — T214와 같은 버전, 원문을 직접 열어 행 번호를 확인)

| 주석 | 효과 | 출처 |
| --- | --- | --- |
| `argocd.argoproj.io/sync-options` `Prune=false` | Git에서 지워도 클러스터 객체를 지우지 않는다("ignored (no prune)"). 클러스터 객체의 주석을 읽는다 | gitops-engine `pkg/sync/sync_context.go` 1224행 `pruneObject`, `pkg/sync/common/types.go` 24행 |
| `argocd.argoproj.io/sync-options` `Delete=false`, `helm.sh/resource-policy: keep` | Application을 지울 때 리소스를 남긴다 | Argo CD `controller/appcontroller.go` 1166~1170행 `shouldBeDeleted`, `util/helm/helm.go` 21~22행 |
| `sync-options`의 그 밖의 값(`Replace`·`Force`·`Validate=false`·`ServerSideApply=false`·`SkipDryRunOnMissingResource`·`PruneLast` 등) | 적용 방식을 바꾼다 | `pkg/sync/common/types.go` 21~52행, `sync_context.go` 1104~1109·1171~1172·1512행 |
| `argocd.argoproj.io/hook` | 훅은 동기화 상태를 저장하지 않고 전체 상태에 영향을 주지 않으며 일반 태스크에서 빠진다. `Skip`만 있으면 적용하지 않고, 알 수 없는 값만 있으면 무시 대상이다 | Argo CD `controller/state.go` 887~891행, `sync_context.go` 786~789행, `pkg/sync/hook/hook.go` 34~41행, `pkg/sync/ignore/ignore.go` 11행, 문서 `docs/user-guide/sync-waves.md` 11·25행 |
| `helm.sh/hook`(값 `crd-install` 제외), `helm.sh/hook-weight`, `helm.sh/hook-delete-policy` | 소스 종류(kustomize)와 무관하게 훅·웨이브·삭제 정책이 된다 | `pkg/sync/hook/helm/hook.go` 5~8행, `hook.go` 26~32행, `pkg/sync/hook/helm/weight.go` 10~18행, `pkg/sync/hook/delete_policy.go` 11~24행 |
| `argocd.argoproj.io/compare-options` `IgnoreExtraneous` | 정리 대상인 리소스가 있어도 OutOfSync로 세지 않는다 | `controller/state.go` 900행 |
| 그 밖에 Argo CD가 읽는 키(`tracking-id`·`ignore-healthcheck`·`client-side-apply-migration-manager`·`deletion-approved`, `link.argocd.argoproj.io/*`·`pref.argocd.argoproj.io/*`·`ignore-resource-updates`) | 추적·상태·UI 동작을 바꾼다 | `common/common.go` 201~231행, gitops-engine `pkg/sync/common/types.go` 19행, 문서 `docs/user-guide/annotations-and-labels.md` 5~20행 |
| `argocd.argoproj.io/sync-wave` | `strconv.Atoi`가 실패하면 오류 없이 `helm.sh/hook-weight`, 그다음 0으로 떨어진다. 오타 하나로 순서(-1 설정·비밀 → 0 마이그레이션 Job → 1 앱)가 바뀐다 | `pkg/sync/syncwaves/waves.go` 12~20행, `pkg/sync/hook/helm/weight.go` 10~18행, `deploy/k8s/base/bff-migrate-job.yaml` 1~5행 |

- 설계 정정: `compare-options`의 `ServerSideDiff`·`IncludeMutationWebhook`은 리소스가 아니라 **Application** 주석에서 읽는다(`controller/state.go` 778~798행 `HasAnnotationOption(app, ...)`).
  리소스에서 읽는 `compare-options` 값은 `IgnoreExtraneous`뿐이다. 이 검사는 키 전체를 거부하므로 결정은 같다.
- 옵션 목록 값은 쉼표로 나누고 공백을 잘라 정확히 비교한다(`pkg/sync/resource/annotations.go` 16~40행). 훅 종류도 같은 함수로 읽는다(`hook.go` 43~58행).
- 주석 키 대소문자: Kubernetes는 키를 소문자로 바꾼 뒤 검사한다(apimachinery v0.34.1 `pkg/api/validation/objectmeta.go` 44~50행 `ValidateAnnotations`, 47행 "case doesn't matter",
  `pkg/util/validation/validation.go` 41~55행 `IsQualifiedName`). 그래서 `Argocd.argoproj.io/sync-wave`도 API를 통과하지만 Argo CD는 맵을 대소문자 그대로 찾으므로 읽지 못한다.
  설계는 "소문자만 통과"로 적었고, 개발 이견을 아키텍처가 받아 이름공간 판정만 대소문자를 무시하도록 바꿨다.
- 지금 렌더에 있는 것: `sync-wave` `"-1"`(production `kustomization.yaml` `generatorOptions` 22행, `external-secret.yaml` 9행), `"1"`(base `web.yaml`·`bff.yaml` 8행),
  `"0"`·`hook: Sync`·`hook-delete-policy: BeforeHookCreation`(base `bff-migrate-job.yaml` 13~15행). `helm.sh` 주석은 없다.

## 작업 내용

### 1. 검사: `scripts/ci/check-argocd-resource-annotations.ts <렌더 파일>`

YAML 읽기는 `rendered-manifest.ts`의 `readResources`·`renderedManifestArgument`·`metadataOf`를 쓴다(한 곳 규칙).

- 검사 대상: 키의 첫 `/` 앞 접두를 소문자로 바꿔 `argocd.argoproj.io`·`helm.sh` 중 하나와 같거나 `.` + 그 값으로 끝나는 주석(`link.`·`pref.argocd.argoproj.io` 포함).
  `/` 없는 키, 다른 접두(`argoproj.io`·`notargocd.argoproj.io`·`alb.ingress.kubernetes.io` 등)는 검사 밖이다.
  키 이름 목록이 아니라 이름공간으로 막아, Argo CD가 새 키를 추가해도 기본 거부가 된다.
- 허용 목록(파일 머리의 데이터 한 곳, 키·리소스 종류·값 규칙·이유). 허용 목록 비교는 키를 대소문자 그대로 비교한다.
  1. `argocd.argoproj.io/sync-wave` — 모든 종류. 값은 `/^(0|-?[1-9][0-9]{0,8})$/`. Atoi가 받는 `+1`·`01`·`-0`·10자리 이상도 거부한다(허용 값은 모두 Atoi가 같은 정수로 읽는다).
  2. `argocd.argoproj.io/hook` — `batch/v1` `Job`만, 값 정확히 `Sync`. 훅은 상태·드리프트 비교에서 빠지므로 한 번 도는 작업에만 둔다(`sync-waves.md` 16행 "tend to be Pod, Job or Argo Workflows").
  3. `argocd.argoproj.io/hook-delete-policy` — `batch/v1` `Job`만, 값 정확히 `BeforeHookCreation`.
  그 밖의 검사 대상 키는 값과 무관하게 거부하고, 메시지는 "검사를 넓히는 변경이 먼저 필요하다"로 끝난다(`argocd-application.ts`의 `widen`).
- 값이 문자열이 아니면 거부, `metadata.annotations`가 객체가 아니면(`null`·배열·문자열) 거부, 주석 없는 리소스는 통과.
- 오류는 모두 모아 한 줄씩(`::error file=<파일>::<kind> <namespace>/<name>: <이유>`), 통과 줄에 리소스 수·검사 대상 주석 수.

### 2. 공유: `nameOf`

오류에 쓰는 `<namespace>/<name>`을 만드는 `nameOf`를 `check-alb-request-validation.ts`에서 `rendered-manifest.ts`로 옮겨 두 검사가 같이 쓴다(개발 제안, 아키텍처 동의).
`check-alb-request-validation.test.ts`를 고치지 않고 통과한다.

### 3. CI: `.github/workflows/test.yml` checks job

ALB 요청 검증 단계 뒤에 `Argo CD resource annotations tests`(`bun test ./scripts/ci/check-argocd-resource-annotations.test.ts`)와
`Argo CD resource annotations (rendered production overlay)`(`bun scripts/ci/check-argocd-resource-annotations.ts "$RUNNER_TEMP/production.yaml"`)를 둔다.
`rendered-manifest.test.ts`의 `renderedChecks`에 새 검사를 더해 "한 번 렌더한 파일을 모든 렌더 검사에 준다" 구조 테스트가 새 단계도 고정한다.
그 테스트 이름의 "두 검사"는 사실과 달라져 "모든 렌더 검사"로 고쳤다. 새 테스트 파일은 테스트 단계가 검사 단계 앞인지 고정한다.

### 4. 문서

`docs/operations/deployment.md`의 Argo CD 문단에서 "확인하지 않는다" 목록의 리소스 주석 항목을 빼고, 이 검사가 확인하는 것과 확인하지 않는 것을 적었다.

### 한계

- 클러스터에서 `kubectl` 등으로 붙인 주석은 보지 못한다. `Prune=false`는 클러스터 객체의 주석을 읽는다(`sync_context.go` 1224행).
- 레이블은 보지 않는다. 기본 추적 방식은 주석이다(Argo CD `util/settings/settings.go` 839~847행 `GetTrackingMethod`, 기본 `annotation`).
- 웨이브 순서(-1 < 0 < 1, 마이그레이션 Job이 Sync 훅이어야 함)는 보지 않는다 — 값이 같은 정수로 읽힌다는 것만 본다.
- `readResources`는 객체가 아닌 문서를 건너뛴다. 이 검사도 같은 전제다. `deploy/k8s/overlays/local`은 보지 않는다.

### 기각한 대안

- `sync-options`·`compare-options` 값 거부 목록: Argo CD가 새 옵션·키를 더하면 조용히 통과한다. 이름공간 기본 거부면 새 키가 곧 실패다.
- 웨이브를 Atoi와 같게(`+1`·`01` 허용): 같은 정수를 여러 글자로 쓰게 두면 검토가 어렵고, 정규형만 허용해도 우리가 쓰는 값은 모두 통과한다.
- 이름공간 판정도 대소문자 그대로: `Argocd.argoproj.io/sync-wave`가 검사 밖이 되어 Argo CD가 못 읽는 웨이브(→ 0)를 놓친다.

## 완료 기준

- [x] `scripts/ci/check-argocd-resource-annotations.test.ts` 72 pass, `scripts/ci` 전체 349 pass. `check-alb-request-validation.test.ts` 무수정 통과,
  `rendered-manifest.test.ts`는 `renderedChecks` 한 줄과 테스트 이름만 바뀜.
- [x] 검사·CI 변이가 모두 1개 이상 실패한다(작업 로그 표).
- [x] 끝까지(CI 임시 커밋): production 오버레이에 (a) bff Deployment `sync-options: Prune=false` (b) bff Deployment `hook: Sync` (c) `external-secret.yaml` 웨이브 `"-1x"`
  (d) 생성 ConfigMap에 `helm.sh/resource-policy: keep`를 넣으면 새 검사 단계만 실패하고(오류 넷), 같은 커밋에서 T212 render source·T214 sync policy·예산·ALB 단계는 통과한다.
  되돌린 커밋에서 새 단계가 통과하고 최종 diff에 `deploy/`가 없다.

## 대화 기록

> **사용자**: 두 회차 진행하자

## 작업 로그

- 2026-12-20: 아키텍처 설계(69회차 PR 1)를 main 코드·Argo CD v3.2.1·gitops-engine 13d5172·apimachinery 원문과 대조했다. 행 번호는 모두 맞았고, 이견 셋을 냈다.
  (1) 접두 대소문자(위 근거), (2) `nameOf` 공유, (3) `compare-options` 근거 정정. 아키텍처가 셋 다 동의했다.
- 2026-12-20: 구현. 새 테스트 64 pass, `scripts/ci` 전체 341 pass(기존 테스트는 위 완료 기준 외 무수정).
- 2026-12-20: 검사·CI 변이 모두 실패(스크립트는 저장소 밖, 프로젝트 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGREPwuKcQ7QFfufCwnLe3nPLP/T216-mutations.py.txt`).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 이름공간을 `startsWith('argocd.argoproj.io/')`로 | 8 |
  | M2 서브도메인 비교를 점 없이 `endsWith` | 2 |
  | M3 `helm.sh` 빼기 | 5 |
  | M4 접두를 마지막 `/` 앞으로 | 1 |
  | M5 이름공간 판정 대소문자 그대로 | 2 |
  | M6 종류 검사 삭제 | 7 |
  | M7 `apiVersion` 검사 삭제 | 2 |
  | M8 값 비교를 `includes`로 | 9 |
  | M9 값 비교를 `startsWith`로 | 5 |
  | M10 값 비교를 `trim` 뒤로 | 3 |
  | M11 웨이브 정규식 `^` 삭제 | 8 |
  | M12 웨이브 정규식 `$` 삭제 | 6 |
  | M13 웨이브를 `Number()`로 | 6 |
  | M14 웨이브를 `parseInt`로 | 9 |
  | M15 웨이브 자릿수 `{0,9}` | 2 |
  | M16 웨이브 `-0` 허용 | 1 |
  | M17 첫 리소스만 | 2 |
  | M18 첫 주석만 | 7 |
  | M19 비문자열 값 통과 | 3 |
  | M20 비객체 `annotations` 통과 | 3 |
  | M21 첫 오류에서 멈춤 | 2 |
  | M22 허용 목록 키 비교 대소문자 무시 | 1 |
  | M23 허용 목록 밖 키 통과 | 17 |
  | M24 검사 단계를 test.yml에서 뺌 | 2 |
  | M25 테스트 단계를 검사 단계 뒤로 | 1 |
  | M26 검사 단계 인자를 다른 파일로 | 2 |
  | M27 종류 비교에서 `kind` 빼기(`apiVersion`만, 리뷰 반영 뒤) | 2 |
  | M28 `hook-delete-policy`를 쉼표로 나눠 포함 여부로(리뷰 반영 뒤) | 3 |
  | M29 웨이브 정규식 `-?`를 `-*`로(리뷰 반영 뒤) | 1 |
- 2026-12-20: PR #230 첫 커밋의 checks job에서 새 검사가 실제 production 렌더를 통과했다(`리소스 15개의 Argo CD·Helm 주석 8개가 모두 허용 목록 ... 안에 있고 종류·값 규칙에 맞는다`).
  같은 job의 Biome이 hook 이유 문자열 한 줄(한글 폭 포함 130 초과)을 다음 줄로 내리라고 해 그대로 고쳤다.
- 2026-12-20: 끝까지 실측. 임시 커밋 `93db97a`가 production 오버레이에 (a) bff Deployment `sync-options: Prune=false` (b) bff Deployment `hook: Sync`
  (c) `external-secret.yaml` 웨이브 `"-1x"` (d) `bff-config` 생성기 `options.annotations`에 `helm.sh/resource-policy: keep`을 넣었다.
  새 검사 단계만 실패했고 오류는 넷이다(ConfigMap `bff-config-<해시>` helm.sh/resource-policy, Deployment bff hook 종류, Deployment bff sync-options, ExternalSecret 웨이브 값).
  같은 job에서 render source·sync policy·렌더·예산·ALB 단계와 그 테스트는 모두 통과했다.
  https://github.com/load28/tooday/actions/runs/50560708316/job/156010474013
  바로 되돌렸고 main과 비교한 `deploy/` diff는 없다.
- 2026-12-20: 리뷰(PR #230 코멘트) 지적 셋에 모두 동의해 테스트만 더했다(검사 코드는 그대로).
  (1) `batch/v1` `CronJob`에 `hook: Sync`·`hook-delete-policy: BeforeHookCreation` 거부 — `IsHook`은 종류를 보지 않으므로(`hook.go` 26~32행) apiVersion만 비교하는 변이(M27)를 막는다.
  (2) `hook-delete-policy` 값 표(`BeforeHookCreation,HookSucceeded`·`' BeforeHookCreation'`·중복·소문자·빈 값·`HookSucceeded`) — Argo CD는 쉼표로 나눠 모두 적용한다(`delete_policy.go` 13~18행). M28을 막는다.
  (3) 웨이브 `"--1"` 거부 — Atoi가 읽지 못한다. M29를 막는다. 새 테스트 72 pass, `scripts/ci` 전체 349 pass, 변이 29개 모두 실패(위 표의 실패 수는 리뷰 반영 뒤 테스트로 다시 잰 값).
