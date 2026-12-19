# T214 — Argo CD Application의 동기화 설정이 Git 렌더 값을 적용에서 빼지 않는지 CI로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: 2026-12-19

## 배경

T209(BFF 종료 예산)·T211(ALB 요청 검증)은 CI가 렌더한 production 매니페스트를 "Argo CD가 적용하는 값"으로 보고 검사한다.
T212는 Argo CD가 같은 렌더를 **요청**하는지(`spec.source`)를 고정했다. 이 문서는 그 렌더가 **적용**되고 라이브 드리프트·Git에서 지운 리소스가 되돌려진다는
나머지 전제 중 저장소 안 Application 쪽(`spec.syncPolicy`·`spec.ignoreDifferences`)을 고정한다.

### 정정된 이유

67회차 노트는 "`RespectIgnoreDifferences=true`면 T209·T211의 적용 주장이 깨진다"고 적었다. Argo CD v3.2.1 소스를 읽으면 그렇지 않다.

- `controller/sync.go` 261~264행: `syncOp.SyncOptions.HasOption("RespectIgnoreDifferences=true")`면 `normalizeTargetResources`로 **`ignoreDifferences`에 적힌 필드만**
  라이브 값으로 패치한 뒤 적용한다(`docs/user-guide/sync-options.md` "Respect ignore differences configs").
  지금 `ignoreDifferences`는 Deployment `/spec/replicas`뿐이라 이 옵션 하나로는 T209(`terminationGracePeriodSeconds` 등)·T211(Ingress 주석)이 깨지지 않는다.
- 진짜 빈칸은 `ignoreDifferences` 대상이 넓어지는 것이다. 무시한 필드는 비교에서 빠져 selfHeal이 드리프트를 되돌리지 않고(`docs/user-guide/diffing.md` "Application Level Configuration"),
  `RespectIgnoreDifferences=true`가 함께 있으면 동기화 때 Git 값도 적용하지 않는다.
- `automated.selfHeal`·`automated.prune`이 꺼지면 클러스터에서 바뀐 값과 Git에서 지운 리소스(예: 옛 Ingress)가 남는다
  (`docs/user-guide/auto_sync.md` "Automatic Self-Healing"·"Automatic Pruning", `types.go` 1535~1544행 기본값 false).

그래서 이 검사는 `syncOptions` 거부 목록이 아니라 `syncPolicy`·`ignoreDifferences` 전체 허용 목록(기본 거부)이다.
`RespectIgnoreDifferences=true`는 허용 목록 밖이라 거부되는 것이지 그 옵션만 특별히 위험해서가 아니다.

## 작업 내용

### 1. 공유 읽기: `scripts/ci/argocd-application.ts`

T212 검사의 "객체 문서가 정확히 하나, `apiVersion: argoproj.io/v1alpha1`, `kind: Application`" 규칙과 `metadata`·`spec` 읽기를 `applicationOf`로 옮겼다.
허용 목록 밖 키를 찾는 `unexpectedKeys`와 "검사를 넓히는 변경이 먼저 필요하다" 문구 `widen`도 두 검사가 같이 쓰도록 옮겼다.
`check-argocd-render-source.ts`는 이것을 쓰도록 바꿨고 동작은 그대로다 — `check-argocd-render-source.test.ts`를 고치지 않고 39 pass.
YAML 읽기는 계속 `rendered-manifest.ts`의 `readResources` 한 곳이다.

### 2. 검사: `scripts/ci/check-argocd-sync-policy.ts <Application 파일>`

기본 거부, 허용 목록은 파일 머리의 데이터 한 곳이다.

0. `metadata.annotations`는 없거나 객체이고, 키는 허용 목록(지금은 빈 목록)에 있어야 한다. 값과 상관없이 키가 하나라도 있으면 거부한다(`skip-reconcile: "false"`도).
   `null`·배열·문자열은 거부한다. 근거는 아래 표의 Application 주석 행(리뷰 지적 반영).
1. `spec.syncPolicy`가 객체로 있어야 하고 키는 `automated`·`syncOptions`·`retry`만 허용한다. `managedNamespaceMetadata`는 거부한다(`types.go` 1445~1455행 `SyncPolicy`).
2. `automated`가 객체로 있어야 하고 키는 `prune`·`selfHeal`만, 둘 다 불리언 `true`여야 한다. 문자열 `"true"`·숫자 `1`은 거부한다.
   `enabled`(`types.go` 1543행 `Enabled *bool`, `false`면 자동 동기화가 꺼진다 — 1458~1459행 `IsAutomatedSyncEnabled`)·`allowEmpty`는 거부한다.
3. `syncOptions`는 없거나 배열이다. 원소는 `CreateNamespace=true`·`ServerSideApply=true` 중 하나와 정확히 같은 문자열이어야 한다.
   Argo CD도 정확한 문자열로 비교한다(`types.go` 1430~1437행 `HasOption`: `option == i`). 같은 허용 원소가 두 번 있어도 통과한다.
4. `retry`는 내용을 보지 않는다. `RetryStrategy`(`types.go` 1471~1478행)는 재시도 횟수·간격·새 리비전으로 다시 시도할지(`refresh`)만 정한다.
5. `spec.ignoreDifferences`는 없거나 배열이다. 항목은 객체이고 키는 `group`·`kind`·`jsonPointers`만 허용한다.
   `name`·`namespace`·`jqPathExpressions`·`managedFieldsManagers`(`types.go` 115~125행 `ResourceIgnoreDifferences`)는 거부한다.
   `jsonPointers`는 비어 있지 않은 배열이고 **모든** 원소가 허용 필드(`group: apps`, `kind: Deployment`, `/spec/replicas`)와 정확히 같아야 한다. `group` 없음·`""`는 거부한다.
6. `syncOptions: null`·`ignoreDifferences: null`(YAML에서 키만 적은 경우)은 "없음"이 아니라 배열이 아닌 값으로 보고 거부한다.

오류는 `::error file=<파일>::<이유>`와 exit 1이고, 허용 목록 밖이면 "검사를 넓히는 변경이 먼저 필요하다"로 끝난다(T212와 같은 형태). 인자가 없으면 `::error::` 한 줄과 exit 1이다.

### 3. CI: `.github/workflows/test.yml` checks job

T212 `Argo CD render source` 단계 바로 뒤, `Render production overlay` 앞에 두 단계를 둔다.

- `Argo CD sync policy tests`: `bun test ./scripts/ci/check-argocd-sync-policy.test.ts`
- `Argo CD sync policy (production Application applies the Git render)`: `bun scripts/ci/check-argocd-sync-policy.ts deploy/argocd/production.yaml`

테스트 단계는 T212 테스트 단계와 따로 둔다. T212 구조 테스트가 그 단계 문자열을 정확히 고정하므로, 같은 단계에 붙이면 T212 테스트를 고쳐야 한다.
새 구조 테스트가 고정하는 것: 검사 단계가 하나이고 인자가 T212 검사 단계의 Application 파일과 같다. 테스트 단계가 검사 단계보다 앞에 있다.

### 4. 문서

`docs/operations/deployment.md` "필수 운영 설정" 표 아래 문단에 이 검사가 확인하는 것과 확인하지 않는 층(아래 표)을 적었다.

### Argo CD가 Git 렌더 값을 적용에서 빼거나 드리프트를 남길 수 있는 층 (Argo CD v3.2.1)

| 층 | 이 검사 | 이유·출처 |
| --- | --- | --- |
| Application `metadata.annotations`(`argocd.argoproj.io/skip-reconcile`·`argocd.argoproj.io/manifest-generate-paths` 등) | 검사함(0번) | `common/common.go` 231행 `AnnotationKeyAppSkipReconcile`, `controller/appcontroller.go` 2354~2366행: `strconv.ParseBool`이 참이면 이 Application을 처리하지 않는다. `controller/state.go` 228·255행: `manifest-generate-paths` 값이 있으면 `UpdateRevisionForPaths`로 바뀐 파일이 그 경로 밖일 때 이전 렌더 캐시를 새 커밋에 그대로 쓴다(`docs/operator-manual/high_availability.md` "Manifest Paths Annotation" 212행) |
| Application `spec.syncPolicy`(`automated`·`syncOptions`·`managedNamespaceMetadata`) | 검사함(1~3번) | `types.go` 1445~1455행, 1535~1544행. `controller/sync.go` 261~264행 |
| Application `spec.ignoreDifferences` | 검사함(5번) | `types.go` 115~125행. `diffing.md` "Application Level Configuration" |
| `argocd-cm` `resource.customizations.ignoreDifferences.<group_kind>`·`resource.customizations.ignoreDifferences.all`, `resource.compareoptions` | 검사하지 않음 | `util/settings/settings.go` 473행(`resource.customizations`)·1096행(`ignoreDifferences` 하위 키), 499행(`resource.compareoptions`). `diffing.md` "System-Level Configuration". 저장소에서는 Terraform Argo CD `helm_release`가 만든다(T212 표의 `argocd-cm` 행과 같은 읽기 문제) |
| `argocd-cm` `resource.exclusions`·`resource.inclusions` | 검사하지 않음 | `settings.go` 475·477행. `docs/operator-manual/declarative-setup.md` "Resource Exclusion/Inclusion": "Resources can be excluded from discovery and sync so that Argo CD is unaware of them." 제외 목록에 있거나 포함 목록에 없는 리소스 종류는 동기화되지 않는다 |
| 리소스 주석 `argocd.argoproj.io/sync-options`(`Prune=false`·`Delete=false`면 Git에서 지운 리소스가 남는다)·`argocd.argoproj.io/compare-options` | 검사하지 않음 | gitops-engine 13d5172(v3.2.1 `go.mod`) `pkg/sync/common/types.go` 12행 `AnnotationSyncOptions`, 24행 `Prune=false`·40행 `Delete=false`. Argo CD `common/common.go` 205행 `AnnotationCompareOptions`. `sync-options.md` "No Prune Resources"·"No Resource Deletion" |
| AppProject `spec.syncWindows` | 검사하지 않음 | `types.go` 2716~2717행. 지금 `deploy/argocd/project.yaml`에 없다 |
| AppProject `clusterResourceWhitelist`·`clusterResourceBlacklist`·`namespaceResourceWhitelist`·`namespaceResourceBlacklist` | 검사하지 않음 | `types.go` 2711~2723행. `deploy/argocd/project.yaml`이 정한다(지금 클러스터 범위는 `Namespace`뿐, 네임스페이스 범위는 `*`/`*`). 허용되지 않은 리소스 종류는 동기화되지 않는다 |
| Application `metadata.namespace` | 검사하지 않음 | `controller/appcontroller.go` 2338~2339행 `isAppNamespaceAllowed`, 2348~2352행: 컨트롤러 네임스페이스나 `argocd-cmd-params-cm`의 `application.namespaces`(또는 컨트롤러·서버의 `--application-namespaces` 인자, `docs/operator-manual/app-any-namespace.md` 34·50행, `argocd-cmd-params-cm.yaml` 39행)에 맞지 않으면 처리하지 않는다. 컨트롤러 네임스페이스는 Terraform `helm_release.argocd`의 `namespace`(지금 `argocd`)가 정하며 이 검사는 읽을 수 없다 |
| 수동 동기화 옵션(`argocd app sync --sync-option`·UI), `kubectl` 등으로 클러스터에서 바꾼 Application | 검사하지 않음 | CI는 저장소만 본다. Application은 `kubectl apply -f`로 손으로 올린다(deployment.md "AWS 첫 배포") |

### 한계

- 위 표의 "검사하지 않음" 일곱 층.
- `deploy/argocd/local.yaml`은 검사하지 않는다(T212와 같다). CI가 렌더해 검사하는 것은 production overlay뿐이다.
- `ServerSideApply=true`는 허용한다. 다른 필드 관리자가 소유한 필드는 남을 수 있다(T212 한계 그대로).

### 기각한 대안

- `syncOptions` 거부 목록(`RespectIgnoreDifferences=true` 등): Argo CD가 새 옵션을 더하거나 같은 효과의 다른 층을 쓰면 조용히 통과한다. 허용 목록이면 새 값이 곧 실패다.
- 옵션 비교를 접두어·대소문자 무시·공백 정리로: Argo CD는 정확한 문자열로 비교하므로, 검사가 느슨하면 Argo CD가 다르게 읽는 값을 통과시킨다.
- `RespectIgnoreDifferences=true`만 특별히 거부: 위 "정정된 이유"대로 그 옵션 자체가 아니라 무시 대상의 넓이가 빈칸이다.

## 완료 기준

- [x] `scripts/ci/check-argocd-sync-policy.test.ts` 72 pass, `check-argocd-render-source.test.ts` 무수정 39 pass.
- [x] 끝까지(CI 임시 커밋): production Application에 (a) `RespectIgnoreDifferences=true` (b) Ingress `/metadata/annotations` 무시 (c) `selfHeal: false` (d) `argocd.argoproj.io/skip-reconcile: "true"`를 넣으면
  새 검사 단계가 실패하고, 같은 커밋에서 T212 render source 단계는 통과한다. 되돌린 뒤 `deploy/` diff가 main과 같다.
- [x] 검사·CI 변이가 모두 1개 이상 실패한다.
- [x] 기존 렌더·예산·ALB 단계가 그대로 초록이다.

## 대화 기록

> **사용자**: 한회차 더하자

## 작업 로그

- 2026-12-19: 아키텍처 설계(68회차 PR 1)에 개발이 동의했다. Argo CD v3.2.1 `controller/sync.go`·`types.go`·`settings.go`·`common/common.go`·`go.mod`,
  gitops-engine 13d5172 `pkg/sync/common/types.go`, 문서 `auto_sync.md`·`diffing.md`·`sync-options.md`를 직접 읽어 행 번호를 확인했다.
  설계와 다른 점: 새 테스트를 T212 테스트 단계에 붙이지 않고 단계를 따로 뒀다(T212 구조 테스트 무수정 조건), `null` 두 경우를 거부로 정했다(아키텍처 수용).
- 2026-12-19: 구현. 새 테스트 62 pass, `scripts/ci` 전체 267 pass(기존 테스트 파일 무수정), 저장소 `deploy/argocd/production.yaml`에 검사를 돌려 통과.
- 2026-12-19: 검사·CI 변이 모두 실패(스크립트는 저장소 밖, 프로젝트 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGREUM7fL9uJZAvLYFBMJfnpUr/T214-mutations.py.txt`).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 `syncOptions`를 `RespectIgnoreDifferences=true` 거부 목록으로 | 7 |
  | M2 `syncOptions`를 `startsWith`로 비교 | 2 |
  | M3 `syncOptions`를 허용 옵션이 값을 포함하는지(`includes`)로 비교 | 1 |
  | M4 `syncOptions`를 `trim` 뒤 비교 | 1 |
  | M5 `prune` 검사 삭제 | 3 |
  | M6 `selfHeal`(둘 다)을 truthy로 비교 | 2 |
  | M7 `ignoreDifferences` 첫 항목만 | 1 |
  | M8 `jsonPointers` 첫 포인터만 | 1 |
  | M9 `ignoreDifferences` 항목 키 허용 목록 삭제 | 5 |
  | M10 `syncPolicy` 키 허용 목록 삭제 | 1 |
  | M11 `automated` 키 허용 목록 삭제 | 2 |
  | M12 `syncOptions: null`을 없음으로 | 2 |
  | M13 `ignoreDifferences: null`을 없음으로 | 2 |
  | M14 빈 `jsonPointers` 허용 | 1 |
  | M15 `kind` 비교 빼기 | 2 |
  | M16 `group` 비교 빼기 | 2 |
  | M17 포인터를 `startsWith`로 비교 | 1 |
  | M18 `automated` 없음 허용 | 2 |
  | M19 `syncPolicy` 없음 허용 | 2 |
  | M20 공유 모듈에서 `kind` 검사 빼기 | 1 |
  | M21 공유 모듈에서 첫 객체 문서만 | 1 |
  | M22 검사 단계를 test.yml에서 뺌 | 2 |
  | M23 검사 단계가 local Application | 1 |
  | M24 테스트 단계를 검사 단계 뒤로 | 1 |
  | M25 주석을 `skip-reconcile`만 막는 거부 목록으로(리뷰 반영 뒤) | 3 |
  | M26 주석 값이 `"true"`일 때만 거부(리뷰 반영 뒤) | 4 |
  | M27 주석 첫 키만 검사(리뷰 반영 뒤) | 1 |
  | M28 주석 검사 통째 삭제(리뷰 반영 뒤) | 9 |
  | M29 주석 `null`을 없음으로(리뷰 반영 뒤) | 1 |
- 2026-12-19: PR #228 첫 커밋은 biome 포맷(줄 나눔 다섯 곳)으로 `checks` job이 실패했고, 포맷만 고친 `04d4089`에서 모든 job이 성공했다.
  새 검사 단계 출력: `deploy/argocd/production.yaml: spec.syncPolicy.automated는 prune·selfHeal이 true이고 syncOptions는 CreateNamespace=true, ServerSideApply=true 안에 있으며, spec.ignoreDifferences가 무시하는 필드는 apps/Deployment /spec/replicas 안에 있다`.
  https://github.com/load28/tooday/actions/runs/50437787065/job/155626516467
- 2026-12-19: 끝까지 변이(PR 브랜치 임시 커밋, CI). 세 커밋 모두 같은 job에서 T212 `Argo CD render source` 단계는 통과했고(`spec.source는 … 항목이 없다`) 새 검사 단계만 실패했다.
  모두 되돌렸고 최종 diff에 `deploy/` 변경은 없다(`git diff origin/main -- deploy/` 빈 출력).

  | 변이 | 커밋 | 바꾼 것 | 새 검사 단계 오류 |
  | --- | --- | --- | --- |
  | (a) | `098344f` | `syncOptions`에 `RespectIgnoreDifferences=true` | `spec.syncPolicy.syncOptions[2] "RespectIgnoreDifferences=true"는 허용하는 옵션(…)이 아니다`. https://github.com/load28/tooday/actions/runs/50438086837/job/155627485444 |
  | (b) | `8eca1f5` | `ignoreDifferences`에 `networking.k8s.io`/`Ingress` `/metadata/annotations` | `spec.ignoreDifferences[1].jsonPointers[0]: networking.k8s.io/Ingress "/metadata/annotations"는 무시를 허용한 필드(…)가 아니다`. https://github.com/load28/tooday/actions/runs/50439092860/job/155630770892 |
  | (c) | `f039fc7` | `automated.selfHeal: false` | `spec.syncPolicy.automated.selfHeal가 불리언 true여야 한다(지금: false)`. https://github.com/load28/tooday/actions/runs/50439147374/job/155631031987 |

  - 되돌리기 커밋: (a) `bdf5999`, (b) `634e91c`, (c) `047c120`.
  - 새 검사 단계가 실패하면 렌더 이후 단계(예산·ALB)는 건너뛴다. 그 단계들은 렌더한 오버레이만 읽고 Application 파일을 읽지 않으므로 이 세 변경으로 결과가 바뀌지 않는다.
- 2026-12-19: 아키텍처 대조 반영(문서). `argocd-cm` `resource.exclusions`·`resource.inclusions`를 확인하지 않는 층에 더했다(Argo CD v3.2.1 `settings.go` 475·477행, `declarative-setup.md` "Resource Exclusion/Inclusion"을 직접 확인).
  deployment.md에서 T212·T214의 Argo CD 문장들이 ALB 문단 사이에 끼어 "항목은 컨트롤러와 같은 규칙으로 나눈다"의 대상이 끊겼으므로, Argo CD 문장들을 ALB 문단 뒤 별도 문단으로 옮겼다(문장 내용은 그대로).
- 2026-12-19: 리뷰 반영(PR 코멘트 issuecomment-7860389459, 아키텍처 결정과 함께). 개발이 동의했다.
  - 같은 Application 파일의 `metadata.annotations`를 허용 목록(지금은 빈 목록)으로 검사한다(위 2절 0번). Argo CD v3.2.1 `common/common.go` 231행, `controller/appcontroller.go` 2338~2366행,
    `controller/state.go` 228·255행, `high_availability.md` "Manifest Paths Annotation"을 직접 확인했다. `applicationOf`가 `metadata`도 돌려주고 T212 테스트는 무수정 39 pass, 새 테스트 72 pass.
  - 변이 M25~M29(위 표)가 모두 실패한다.
  - 확인하지 않는 층에 AppProject 리소스 목록 네 개(`types.go` 2711~2723행)와 Application `metadata.namespace`(`appcontroller.go` 2338~2352행)를 표와 deployment.md에 더했다.
  - 첫 커밋은 biome 포맷 한 곳(테스트의 긴 `toContain` 줄)으로 `checks` job이 실패했고 `8e888cc`에서 고쳤다.
  - 끝까지 변이 (d): `8c74491`에서 Application에 `argocd.argoproj.io/skip-reconcile: "true"` 주석을 넣었다. T212 단계는 통과했고 새 검사 단계만
    `metadata.annotations.argocd.argoproj.io/skip-reconcile가 있다 — …`로 실패했다. https://github.com/load28/tooday/actions/runs/50440836878/job/155636452466
    되돌리기 커밋 `7cfdc0e`, 최종 diff에 `deploy/` 변경 없음.
- 2026-12-19: 아키텍처 재대조 반영(문서). `application.namespaces`는 `argocd-cm`이 아니라 `argocd-cmd-params-cm`의 키다(Argo CD v3.2.1 `app-any-namespace.md`·`argocd-cmd-params-cm.yaml`을 직접 확인). deployment.md와 층 표를 고쳤다.
