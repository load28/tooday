# T212 — Argo CD Application이 CI와 같은 렌더를 요청하는지 CI로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: 2026-12-19

## 배경

T209(BFF 종료 예산)와 T211(ALB 요청 검증)은 CI가 `kustomize build deploy/k8s/overlays/production`(kustomize 5.7.0, 옵션 없음)으로 렌더한 결과를
"Argo CD가 적용하는 값"으로 보고 검사한다. 이 주장은 Argo CD가 같은 경로를 같은 방식으로 렌더할 때만 참이다. T211 문서 "한계" 첫 줄은
이 전제를 "검사하지 않음"으로 적었다: 예를 들어 Application `spec.source.kustomize.commonAnnotations`로 `load-balancer-attributes`를 넣으면
적용 값은 바뀌는데 CI는 통과한다.

67회차 아키텍처가 Argo CD v3.2.1 소스로 렌더를 바꿀 수 있는 층을 모두 찾았다(아래 표). 개발이 같은 소스를 다시 읽어 확인했다.
렌더 경로: `reposerver/repository/repository.go` `GenerateManifests` → `GetAppSourceType`(1702행) → kustomize `Build`.

## 작업 내용

### 1. 검사: `scripts/ci/check-argocd-render-source.ts <Application 파일> <오버레이 경로>`

기본 거부, 허용 목록으로 본다. YAML은 `rendered-manifest.ts`의 `readResources`·`fields`로 읽는다(YAML 읽기는 그 한 곳, T211 구조 테스트 그대로).

1. 객체 문서가 정확히 하나이고 `apiVersion: argoproj.io/v1alpha1`, `kind: Application`이다.
2. `spec` 키는 `project`·`destination`·`source`·`syncPolicy`·`ignoreDifferences`만 허용한다. `sources`(빈 배열도)·`sourceHydrator`·`info`·`revisionHistoryLimit`은 거부한다.
   `syncPolicy`·`ignoreDifferences`는 렌더가 아니라 적용·비교 설정이라 허용한다(한계의 "적용 층").
   `info`·`revisionHistoryLimit`은 렌더에 영향이 없지만 지금 쓰지 않으므로 기본 거부에 남긴다 — 쓰려면 검사를 넓히는 변경이 먼저다.
3. `spec.source` 키는 `repoURL`·`targetRevision`·`path`만 허용하고 셋 다 문자열이어야 한다.
   `kustomize`·`helm`·`directory`·`plugin`·`chart`·`ref`·`name`은 거부한다.
4. `spec.source.path`가 둘째 인자와 정확히 같은 문자열이다. 끝 `/`, `./` 앞붙임처럼 같은 디렉터리를 다르게 적은 값도 거부한다.
5. 둘째 인자 디렉터리에 이름이 `.argocd-source`로 시작하는 항목이 있으면 거부한다. Argo CD가 읽는 `.argocd-source.yaml`과
   `.argocd-source-<앱 이름>.yaml`(apps-in-any-namespace면 앱 이름이 `<네임스페이스>_<이름>`)을 앱 이름 표기와 무관하게 막는다.
   `.gitkeep`처럼 다른 점 파일과 점 없는 `argocd-source.yaml`은 통과한다(Argo CD가 읽지 않는다).

오류는 `::error file=<파일>::<이유>`와 exit 1이다. 허용 목록 밖 키는 "검사를 넓히는 변경이 먼저 필요하다"로 끝난다(T209·T211과 같은 형태).
인자가 둘이 아니면 `::error::` 한 줄과 exit 1이다.

### 2. CI: `.github/workflows/test.yml` checks job

`Install kustomize` 뒤, `Render production overlay` 앞에 두 단계를 둔다.

- `Argo CD render source tests`: `bun test ./scripts/ci/check-argocd-render-source.test.ts`
- `Argo CD render source (production Application = CI render)`:
  `bun scripts/ci/check-argocd-render-source.ts deploy/argocd/production.yaml deploy/k8s/overlays/production`

렌더 단계 문자열은 바꾸지 않는다. 테스트 파일의 구조 테스트가 두 가지를 고정한다: 검사 단계가 하나이고 둘째 인자가 유일한 `kustomize build` 단계의 경로와 같으며
렌더 단계보다 앞에 있다. 테스트 단계는 검사 단계보다 앞에 있다.

### 3. 문서

`docs/operations/deployment.md` "필수 운영 설정" 표 아래 문단의 전제 문장을 바꿨다: 저장소 안 Application 쪽은 CI가 확인하고(T212),
`argocd-cm`·kustomize 버전·클러스터에서 바꾼 값은 확인하지 않는다. T209·T211 문서는 이력이라 고치지 않는다.

### Argo CD가 렌더를 CI와 다르게 만들 수 있는 층 (Argo CD v3.2.1)

| 층 | 이 검사 | 이유·출처 |
| --- | --- | --- |
| Application `spec.source`의 렌더 설정(`kustomize`·`helm`·`directory`·`plugin`·`chart`·`ref`·`name`) | 검사함(3번) | `pkg/apis/application/v1alpha1/types.go` 189~209행 `ApplicationSource` 필드 전체. `ExplicitType`(3479행)이 `kustomize`·`helm`·`directory`·`plugin`으로 도구를 정한다. `util/kustomize/kustomize.go` 168~370행은 `kustomize` 설정을 `kustomize edit`로 kustomization에 적용한 뒤 빌드한다 |
| `spec.sources`(다중 소스), `spec.sourceHydrator` | 검사함(2번) | `types.go` 93~97행 필드, 275행 `HasMultipleSources`: `sourceHydrator`가 없고 `sources`가 비어 있지 않으면 `source` 대신 쓴다 |
| 경로의 오버라이드 파일 `.argocd-source.yaml`·`.argocd-source-<앱>.yaml` | 검사함(5번) | `reposerver/repository/repository.go` 73~74행 파일 이름, 1647~1697행 `mergeSourceParameters`: 두 파일을 JSON merge patch로 source에 합친다. 합친 뒤 `chart`·`path`·`repoURL`·`targetRevision`은 원래 값으로 되돌리므로(1691~1694행) 이 파일로 바꿀 수 있는 것은 3번에서 거부하는 렌더 설정이다. 문서 `docs/user-guide/parameters.md` "Store Overrides In Git" |
| Application 경로 = CI 렌더 경로 | 검사함(4번, 구조 테스트) | CI 렌더는 `deploy/k8s/overlays/production` 하나다 |
| `argocd-cm`: `kustomize.buildOptions`(`.<버전>` 포함), `kustomize.path.<버전>`, `kustomize.enable`, 설정 관리 플러그인 사이드카 | 검사하지 않음 | `kustomize.go` 385행: `buildOptions`가 있으면 `kustomize build <path> <옵션>`이 된다. `util/settings/settings.go` 565~569행 `kustomize.enable`, 912~929행 `GetEnabledSourceTypes`: 값이 비어 있지 않고 정확히 `true`가 아니면 kustomize를 끈다. 그러면 `util/app/discovery/discovery.go` 65행이 경로를 kustomize로 탐지하지 않아 일반 YAML 디렉터리로 렌더한다(`docs/user-guide/tool_detection.md` "Disable built-in tools"). `util/app/discovery/discovery.go` 37~48행: 플러그인 탐지가 kustomize 탐지보다 먼저다. 저장소에서는 `deploy/terraform/addons.tf`의 Argo CD `helm_release`가 만드는데, helm provider의 `set_wo`는 write-only라 plan·terraform test에서 값을 읽을 수 없어 다른 읽기 방법의 설계가 먼저다(67회차 아키텍처 노트, 다음 후보) |
| Argo CD가 쓰는 kustomize 바이너리 버전 | 검사하지 않음 | `hack/tool-versions.sh` 15행 `kustomize5_version=5.7.0`(v3.2.1) ↔ CI `KUSTOMIZE_VERSION`. 지금은 deployment.md "BFF Pod 종료 시간" 절의 수동 규칙이다. 차트 values(`global.image.tag`, 기본은 차트 `appVersion`)로 Argo CD 이미지 태그를 바꾸면 이미지에 든 kustomize도 바뀐다(차트 9.1.5 `values.yaml` 61~62행, 지금 `helm_release`에 values 없음) |
| 저장소 밖: 클러스터의 Application을 `argocd app set`·UI·`kubectl edit`로 바꾼 값, `argocd-cm` 직접 수정 | 검사하지 않음 | Application은 `kubectl apply -f`로 손으로 올린다(deployment.md "AWS 첫 배포" 6번). CI는 저장소만 본다 |
| Application 파일 안 같은 키 중복 | 검사하지 않음 | Bun YAML은 뒤 값을 쓰고, `kubectl`이 쓰는 sigs.k8s.io/yaml v1.6.0 `YAMLToJSON` 주석은 "Duplicate fields are case-sensitively ignored in an undefined order"라, 검사가 본 값과 클러스터에 올라간 값이 다를 수 있다(67회차 아키텍처 확인) |

### 한계

- 위 표의 "검사하지 않음" 네 층.
- 렌더가 아니라 적용을 바꾸는 층은 보지 않는다: `syncOptions`의 `RespectIgnoreDifferences=true`와 `ignoreDifferences`가 함께 있으면 무시한 필드는 Git 값 대신
  라이브 값이 남고, `ServerSideApply=true`면 다른 관리자가 소유한 필드가 남을 수 있다. 지금 `RespectIgnoreDifferences`는 없다.
- `deploy/argocd/local.yaml`은 검사하지 않는다. CI가 렌더해 검사하는 것은 production overlay뿐이다.
- `repoURL`·`targetRevision`이 이 저장소·`main`인지는 보지 않는다. 문자열인지만 본다.

### 기각한 대안

- 거부 목록(`kustomize` 등 알려진 키만 거부): Argo CD가 새 렌더 필드를 더하면 조용히 통과한다. 허용 목록이면 새 키가 곧 실패다.
- 경로를 정규화해 비교(끝 `/`·`./` 허용): Argo CD는 `path`를 그대로 쓰고, 같은 디렉터리를 가리키는지 판단하는 규칙을 따로 두면 그 규칙이 또 하나의 전제가 된다.
  정확히 같은 문자열만 허용하면 판단할 것이 없다.
- 오버라이드 파일을 Argo CD와 같은 두 이름으로만 확인: 앱 이름 표기(apps-in-any-namespace의 `<네임스페이스>_<이름>`)를 흉내 내야 한다. 접두어로 막으면 표기와 무관하다.

## 완료 기준

- [x] `scripts/ci/check-argocd-render-source.test.ts` 39 pass(검사를 프로세스로 실행 37행 + CI 구조 2행).
- [x] 끝까지(CI 임시 커밋): Application에 `spec.source.kustomize`를 넣으면 새 단계가 실패한다. 오버레이에 `.argocd-source.yaml`을 두면 새 단계가 실패하고,
  같은 커밋에서 main의 ALB 검사 테스트·검사는 통과한다(CI 렌더가 그 파일을 읽지 않음). 되돌린 뒤 `deploy/` diff가 main과 같다.
- [x] 기존 렌더·예산·ALB 테스트를 고치지 않고 통과한다.
- [x] 검사·CI 변이가 모두 1개 이상 실패한다.

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-19: 아키텍처 설계(67회차 PR 1)에 개발이 동의했다. Argo CD v3.2.1 `repository.go`·`types.go`·`kustomize.go`·`discovery.go`·`hack/tool-versions.sh`를 직접 읽어 표의 행 번호를 확인했다.
- 2026-12-19: 구현. 새 테스트 36 pass, `scripts/ci` 전체 테스트 164 pass(기존 테스트 파일 무수정), 저장소 `deploy/argocd/production.yaml`에 검사를 돌려 통과.
- 2026-12-19: 검사·CI 변이 모두 실패(M19·M20은 리뷰 반영 뒤 값)(스크립트는 저장소 밖, 프로젝트 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE22LGCYBQoiydipA9du2uES/T212-mutations.py.txt`).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 source 허용 목록을 거부 목록 `kustomize`만으로 | 6 |
  | M2 `sources`는 비어 있지 않을 때만 거부 | 1 |
  | M3 `sourceHydrator` 빼먹음(허용) | 1 |
  | M4 path 비교를 `startsWith` | 2 |
  | M5 path 비교를 `includes`(path가 CI 경로를 포함) | 3 |
  | M6 path 비교를 `includes`(CI 경로가 path를 포함) | 1 |
  | M7 path 끝 `/` 정규화 | 1 |
  | M8 오버라이드 파일을 `.argocd-source.yaml` 한 이름만 | 2 |
  | M9 오버라이드 파일을 `includes('argocd-source')`로 | 1 |
  | M10 첫 객체 문서만 본다 | 1 |
  | M11 kind 검사 빼기 | 1 |
  | M12 apiVersion 검사 빼기 | 1 |
  | M13 source 값 문자열 검사 빼기 | 5 |
  | M14 spec 허용 목록에 `info` 추가 | 1 |
  | M15 검사 단계를 렌더 뒤로 | 1 |
  | M16 검사 단계가 다른 오버레이 경로 | 1 |
  | M17 테스트 단계를 검사 뒤로 | 1 |
  | M18 검사 단계가 local Application | 1 |
  | M19 source 값 검사를 "값이 있는가"로(리뷰가 찾은 생존 변이) | 2 |
  | M20 spec 허용 목록에 `revisionHistoryLimit` 추가(리뷰가 찾은 생존 변이) | 1 |
- 2026-12-19: PR #225 첫 커밋은 biome 포맷 두 곳(줄 나눔)으로 `checks` job이 실패했고, 포맷만 고친 `a02dfcf`에서 모든 job이 성공했다.
  새 검사 단계 출력: `deploy/argocd/production.yaml: spec.source는 deploy/k8s/overlays/production를 렌더 설정 없이 가리키고, 그 경로에 .argocd-source로 시작하는 항목이 없다`.
  https://github.com/load28/tooday/actions/runs/50426920141/job/155590738512
- 2026-12-19: 끝까지 변이(PR 브랜치 임시 커밋, CI). 모두 되돌렸고 최종 diff에 `deploy/` 변경은 없다(`git diff origin/main -- deploy/` 빈 출력).

  | 변이 | 커밋 | 바꾼 것 | 결과 |
  | --- | --- | --- | --- |
  | (a) | `570848d` | `deploy/argocd/production.yaml` `spec.source`에 `kustomize.commonAnnotations`(`load-balancer-attributes: idle_timeout.timeout_seconds=60`) | 새 검사 단계 실패: `spec.source.kustomize가 있다 — …`. 렌더 이후 단계는 건너뜀. https://github.com/load28/tooday/actions/runs/50427312216/job/155591944266 |
  | (b) | `cd09869` | 오버레이에 `.argocd-source.yaml`(`kustomize.patches`로 Ingress `tooday`의 `load-balancer-attributes`를 `idle_timeout.timeout_seconds=60`으로 바꿈), 같은 커밋에서 새 검사 단계에만 `continue-on-error: true` | 새 검사 단계 exit 1: `deploy/k8s/overlays/production에 .argocd-source.yaml가 있다 — …`. 이어진 렌더·예산·ALB 검사는 통과했다(`Ingress tooday/tooday의 ALB 속성에 … 있다`) — CI 렌더는 이 파일을 읽지 않으므로 Argo CD가 strictest 등이 빠진 값을 적용해도 main의 ALB 검사로는 잡히지 않는다. https://github.com/load28/tooday/actions/runs/50427413579/job/155592372260 |

  - (b)의 `continue-on-error`는 뒤 단계를 돌리려고 그 커밋에만 넣었다. 그래서 GitHub API의 단계 결론은 success로 보이고, 로그의 `##[error]`·`exit code 1`이 단계 실패를 보여 준다.
  - 되돌리기 커밋: (a) `b1fdafe`, (b) `ed90861`.
- 2026-12-19: 아키텍처 대조 반영(문서). 층 표 `argocd-cm` 행에 `kustomize.enable`, kustomize 버전 행에 차트 이미지 태그를 더했고, deployment.md의 확인하지 않는 범위를 `argocd-cm`의 kustomize 설정 전체로 넓혔다.
  키 이름은 Argo CD v3.2.1 `settings.go` 565~569행이 읽는 `kustomize.enable`이다. `docs/operator-manual/argocd-cm.yaml` 예시의 `kustomize.enabled`는 코드가 읽지 않는 키라 근거로 쓰지 않았다.
- 2026-12-19: 리뷰 반영. 테스트에 문자열이 아닌 `spec.source` 값 거부 두 행(`targetRevision: 1.10`은 YAML이 숫자 1.1로 읽음, `path: 123`은 경로 비교를 건너뛰던 자리)과
  `spec.revisionHistoryLimit` 거부 한 행을 더했다(39 pass). 리뷰가 찾은 생존 변이 두 개(M19·M20)가 이제 실패한다. 검사 코드는 바꾸지 않았다.
  deployment.md의 확인하지 않는 목록에 `repoURL`·`targetRevision` 값, Application 파일 안 같은 키 중복을 더했고, `kustomize.enable`이 꺼지는 정확한 조건을 표에 적었다.
