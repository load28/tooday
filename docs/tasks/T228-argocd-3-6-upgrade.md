# T228 — Argo CD를 클러스터 버전(1.36)에서 시험된 가장 새 마이너 3.6으로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

T226에서 `kubernetes_version` 기본값이 1.36이 되어, `docs/operations/deployment.md` "Argo CD 버전" 규칙 1(지원 중인 세 마이너 가운데 Tested versions 행에
`kubernetes_version`이 있는 가장 새 마이너)이 3.5가 아니라 3.6을 고른다. 75회차 아키텍처 설계가 이 태스크로 정했다.

지금 3.5.13도 패치 지원 중이다(3.8 GA 예정일 2027-05-04까지). 그래서 이 태스크는 EOL 대응이 아니라 정한 규칙을 따르고 지원 기간을 한 분기 늘리는 일이다.

| 근거 | 원문·내용 |
| --- | --- |
| argo-cd v3.6.7 `docs/operator-manual/tested-kubernetes-versions.md` | 3.6 → v1.37, v1.36, v1.35, v1.34 / 3.5 → v1.36, v1.35, v1.34, v1.33 |
| argo-cd 태그(`git ls-remote`, 2026-12-22) | 3.6 최신 패치 v3.6.7(커밋 `803c55c`). v3.7.0-rc1은 프리릴리스다 |
| 고정한 일정표(`scripts/ci/pinned-argocd-release-schedule.ts`) | 3.7 GA 2027-02-02, 3.8 GA 2027-05-04, 3.9 GA 2027-08-03 |
| `deploy/terraform/variables.tf` `kubernetes_version` | 기본값 1.36 |

## 작업 내용

목적 하나: Argo CD를 3.6의 최신 패치로 올린다.

### 1. 버전 고르기 — 차트 10.20.12 + 이미지 태그 v3.6.7

argo-helm `index.yaml`(gh-pages `075bc22`, `generated: 2026-12-21T12:24:05Z`)에서 `appVersion`이 v3.6.x인 프리릴리스 아닌 가장 새 차트를 골랐다.

| 차트 | appVersion | kubeVersion | created | digest |
| --- | --- | --- | --- | --- |
| 10.11.7(지금) | v3.5.7 | `>=1.25.0-0` | 2026-11-03T14:44:04Z | `9f24a574ead97a1a68af447ab2678073c5e16a98ff9385aee766daf74361f04e` |
| 10.20.12 | v3.6.6 | `>=1.25.0-0` | 2026-12-14T13:44:36Z | `f97db3ace770f5e137a21fe0faaa4b5b849276991c4062c1e88ace8b6c147d22` |

v3.6.7은 차트 10.20.12보다 하루 뒤(2026-12-15)에 나왔고 보안 수정 네 개를 담는다(병합 `ca70f05` "ghsa-patches-dec-15-2026-release-3.6"):
`55f358e` "fix(git): refuse implicit bare repositories", `3e1f900` "fix: refuse helm post-renderer in kustomize helm wrapper",
`c7cc018` "fix(extension): don't forward client-supplied Argo CD headers to backends", `c0fb624` "fix(badge): escape text inserted into the status badge SVG".
차트만 올리면 이 수정이 빠지므로 `global.image.tag`를 v3.6.7로 둔다.

`deployment.md` 규칙 4의 조건을 확인했다.

- `git diff v3.6.6 v3.6.7 -- manifests/crds`: 차이 없음.
- `manifests/install.yaml` 차이: 이미지 `v3.6.6`→`v3.6.7` 8곳뿐이다.
- 차트 10.20.12 `templates/crds/` 세 CRD의 `spec`이 v3.6.7 `manifests/crds/*-crd.yaml`의 `spec`과 같다(템플릿 줄을 지우고 YAML로 비교).
- 태그 우선순위: `templates/_common.tpl` 37~39행 `argo-cd.defaultTag`, `templates/argocd-server/deployment.yaml` 73행,
  `templates/argocd-application-controller/statefulset.yaml` 82행. 3.5 차트와 같은 방식이다(컴포넌트별 태그 → `global.image.tag` → `appVersion`).

나중에 차트 `appVersion`이 태그와 같아져도 `argocd-values.yaml`의 태그 줄은 지우지 않는다. 지원 기간 검사(T227)가 이 파일에서 마이너를 읽는다.

### 2. kustomize는 5.8.3 그대로

argo-cd v3.6.7 `hack/tool-versions.sh` 22행은 `KUSTOMIZE_VERSION=5.8.3`이고 `hack/installers/checksums/kustomize_5.8.3_linux_amd64.tar.gz.sha256`은
`cb9e31198d3f63b44848bd0afc4c8efc56e6cfef9c93a4a39a211940e6decd61`이다. `.github/workflows/test.yml`의 지금 값과 같아 바꾸지 않는다.

### 3. 차트 업그레이드 노트(10.11.7 → 10.20.12)

차트 10.20.12 README "Changelog" 절에서 10.11.7보다 크고 10.20.12 이하인 항목은 셋이다.

| 항목 | 내용 | 우리 영향 |
| --- | --- | --- |
| 10.13.0 | 애플리케이션 컨트롤러 StatefulSet과 이름이 같은 헤드리스 Service를 차트가 만든다. 직접 만든 같은 이름 Service가 있으면 업그레이드가 실패한다 | 없음. 우리는 그 Service를 만들지 않는다. StatefulSet `serviceName`은 두 차트에서 같다(21행) |
| 10.17.0 | 파드 템플릿에서 `helm.sh/chart` 라벨을 뺀다. "Upgrading rolls every Argo CD pod once" | 업그레이드 때 모든 Argo CD 파드가 한 번 재시작한다. 이 라벨로 파드를 고르는 곳은 없다 |
| 10.20.0 | repo-server·Redis 파드가 서비스 계정 토큰을 마운트하지 않는다 | 없음. 플러그인 사이드카·Vault·추가 컨테이너를 쓰지 않는다 |

README 업그레이드 절에 없는 차이는 두 차트를 우리 values와 쿠버네티스 1.36.0으로 렌더해 비교했다(작업 로그). 종류·이름 목록은 59개에서 58개가 되고, 차이는 셋이다.

| 차이 | 이유와 영향 |
| --- | --- |
| Service `argo-cd-argocd-application-controller` 추가 | 위 10.13.0 |
| ClusterRole·ClusterRoleBinding `argo-cd-argocd-notifications-controller` 삭제 | 차트가 `notifications.clusterRoleRules.enabled`, `application.namespaces`, `notificationscontroller.selfservice.enabled`, `notifications.clusterRoleRules.rules` 중 하나가 있을 때만 만든다(`templates/argocd-notifications/clusterrole.yaml` 1행). 우리는 넷 다 두지 않는다. 클러스터 전체 권한이 빠지고, argocd 네임스페이스의 Role·RoleBinding(`templates/argocd-notifications/role.yaml`·`rolebinding.yaml`)이 남아 그 안의 Application·AppProject·ConfigMap·Secret 권한을 준다. 차트 `values.yaml` 4505행도 "so the controller only gets namespace-scoped permissions"라고 적는다. 우리 Application은 argocd 네임스페이스에만 있어 영향이 없다 |

양쪽에 있는 객체(CRD 제외)의 값 차이는 이미지 태그·버전 라벨과 위 표의 라벨·토큰 마운트 말고 다음뿐이다.

- Argo CD·Dex 파드와 `redis-secret-init` Job의 파드 수준 `securityContext`에 `seccompProfile: RuntimeDefault`가 붙는다(차트 `values.yaml` `global.securityContext` 등의 기본값 변경). 이 Job은 `helm.sh/hook-delete-policy: before-hook-creation`인 Helm 훅이라 업그레이드 때 지우고 다시 만든다. 불변 필드에 걸리지 않는다.
- `argocd-cmd-params-cm`에서 값을 읽는 선택(optional) 환경 변수가 늘었다. 우리는 그 키를 두지 않는다.
- 컨트롤러가 OTLP 수집기 CA용으로 `argocd-tls-certs-cm`을 마운트한다(4절 OpenTelemetry).
- `argocd-server` ClusterRole에 `*/finalizers` `update` 규칙 하나, `argocd-cm`의 Application 갱신 무시 경로, `argocd-ssh-known-hosts-cm`의 `[altssh.bitbucket.org]:443` 키가 더해진다. 우리 저장소 주소는 HTTPS GitHub다.
- server·repo-server·컨트롤러 파드 템플릿의 `checksum/cm` 주석이 바뀐다. 위 `argocd-cm` 변경에서 나온 값이다.

### 4. Argo CD 업그레이드 노트(3.5 → 3.6) 대조

원문은 argo-cd v3.6.7 `docs/operator-manual/upgrading/3.5-3.6.md`다. 우리 설정은 [T224](T224-argocd-3-5-upgrade.md) 4절과 같다.

| 항목 | 우리 영향 |
| --- | --- |
| Helm 4.3.3 JSON 스키마가 외부 URL·파일 `$ref`를 지원하지 않음 | 없음. Helm 소스를 쓰지 않는다(T212가 `spec.source` 키를 제한) |
| OpenTelemetry: repo-server 헤더 환경 변수 이름, `=`가 든 헤더 값, 수집기 TLS, 부모 기반 샘플러, 계측 라이브러리 | 없음. OTLP를 켜지 않는다 |
| `argocd app diff --local --server-side-generate` 기본 포함 경로 | 없음. CLI diff를 쓰지 않는다 |
| `resource.selectors`에 맞지 않는 리소스를 적용하지 않음 | 없음. 설정하지 않는다 |
| **`ServerSideApply=true`가 Server-Side Diff를 씀** | **있음. 5절** |
| GitOps Promoter 헬스 상태 | 없음. 쓰지 않는다 |
| 헬스 전환 이벤트 문구에 원인 리소스 추가 | 없음. 이벤트 문구를 읽는 코드가 없다 |
| Progressive Sync가 주석에 기대어 진행 | 없음. ApplicationSet을 쓰지 않는다 |
| CloudNativePG `Database` 헬스 체크 | 없음. 쓰지 않는다 |
| 삭제 중 헬스 메시지 | 없음. 메시지를 읽는 코드가 없다 |
| `Cluster` `configHash` 필드, gitops-engine `Create()` 인자 | 없음. API·라이브러리로 쓰지 않는다 |

Application CRD의 3.5.13→3.6.7 차이는 `directory.disableExtensionFilter` 추가와 설명뿐이다. T212는 `spec.source` 키를 `repoURL`·`targetRevision`·`path`만 허용하므로 새 키를 이미 거부한다.

### 5. Server-Side Diff

`deploy/argocd/production.yaml`은 `syncOptions`에 `ServerSideApply=true`가 있어 3.6부터 Server-Side Diff로 비교한다
(argo-cd v3.6.7 `controller/state.go` 1210~1217행 `shouldUseServerSideDiff`). 그대로 받아들인다.

- 3.5까지 쓰던 Structured-Merge Diff는 없어졌다("this strategy has been discontinued in favour of Server-Side Diff"). Server-Side Diff는 "Stable (Since v3.1.0)"이다(`docs/user-guide/diff-strategies.md`).
- 끄는 방법은 Application 주석 `argocd.argoproj.io/compare-options: ServerSideDiff=false`뿐이고, 그러면 Legacy 클라이언트 쪽 비교로 떨어진다. T214는 Application 주석을 허용하지 않는다.

바뀌지 않는 것

- HPA가 바꾸는 `/spec/replicas`의 `ignoreDifferences`: dry-run 결과와 클러스터 값 양쪽에 같은 `Normalize`가 적용된다(`gitops-engine/pkg/diff/diff.go` 196·202행).
- 마이그레이션 Job(`bff-migrate`): 배포마다 이미지가 바뀌어 불변 필드인 파드 템플릿이 달라지지만, `argocd.argoproj.io/hook: Sync` 훅은 `sync.Reconcile`이 비교 대상에서 먼저 빼므로(`gitops-engine/pkg/sync/reconcile.go` 13~28·71~72행) dry-run apply를 받지 않는다.
- 아직 클러스터에 없는 리소스: dry-run을 하지 않는다(`gitops-engine/pkg/diff/diff.go` 147~163행). 첫 배포의 비교는 웹훅을 부르지 않는다.
- 변경(mutating) 웹훅이 바꾼 값: 기본으로 비교에서 빠진다(`docs/user-guide/diff-strategies.md` "Mutation Webhooks").
- 권한: 차트 기본 컨트롤러 ClusterRole이 모든 리소스·동사를 허용한다(차트 10.20.12 `templates/argocd-application-controller/clusterrole.yaml`).

달라지는 것: dry-run에 검증 웹훅이 돈다. 한 리소스의 dry-run이라도 실패하면 비교 전체가 오류가 되어 `ComparisonError`가 붙고 동기화 상태가 `Unknown`이 된다(`controller/state.go` 1004~1009·1119~1120행).
자동 동기화는 `OutOfSync`일 때만 돌므로 `Unknown`인 동안 새 배포와 selfHeal이 멈춘다(`controller/appcontroller.go` 2687~2691행). 예전에는 같은 문제가 동기화 실패로 보였다.

비교할 때마다 모든 리소스에 dry-run을 보내지는 않는다. 비교 결과를 캐시한다(`controller/state.go` 1275~1326행 `useDiffCache`, `util/argo/diff/diff.go` 340~389행 `diffArrayCached`).

| 경우 | dry-run을 보내는 리소스 |
| --- | --- |
| 새 리비전, Application 설정 변경, 새로고침 요청, 지금 상태가 `Unknown`, 캐시 없음 | 이미 있는 리소스 전부 |
| 그 밖(주기적 비교 포함) | `resourceVersion`이 지난 비교와 다른 리소스만 |

새 리비전이어도 `manifest-generate-paths` 주석이 있으면 캐시를 쓸 수 있지만, T214가 Application 주석을 허용하지 않으므로 우리는 해당 없다.
업그레이드 노트의 Impact는 "Expect additional kube-apiserver load from the dry-run requests, proportional to the number of resources in Applications that use `ServerSideApply=true`"라고 적는다. 우리 Application은 하나이고 훅이 아닌 렌더 리소스는 14개다.

우리 렌더의 종류와 애드온 차트 웹훅을 원문으로 대조했다(external-secrets 태그 `helm-chart-3.0.0`, eks-charts `2070443`의 aws-load-balancer-controller 3.8.0). 두 릴리스의 values(`addons.tf`)는 웹훅 값을 바꾸지 않는다.

| 웹훅 | 보는 종류·동작 | failurePolicy | 이미 있는 리소스의 비교에서 |
| --- | --- | --- | --- |
| ESO `validate.externalsecret.external-secrets.io`(`templates/validatingwebhook.yaml` 70~85행) | `external-secrets.io/v1` `externalsecrets` CREATE·UPDATE·DELETE | `Fail`(`values.yaml` 565행), 5초 | 돈다: `ExternalSecret` `bff-secrets` |
| ESO `validate.secretstore…`·`validate.clustersecretstore…` | `secretstores`·`clustersecretstores` | `Fail` | 해당 없음. `ClusterSecretStore`는 Argo CD 밖에서 적용한다(`deploy/k8s/cluster`) |
| LBC `vingress.elbv2.k8s.aws`(`templates/webhook.yaml` 357~404행) | `networking.k8s.io/v1` `ingresses` CREATE·UPDATE | `Fail`(`values.yaml` 244행 `ingressValdationFailurePolicy`) | 돈다: `Ingress` `tooday` |
| LBC `vingressclassparams…`·`vtargetgroupbinding…` | `ingressclassparams`·`targetgroupbindings` | `Fail` | 해당 없음. 렌더에 없다 |
| LBC `mservice.elbv2.k8s.aws`(변경 웹훅) | `v1` `services` CREATE만(`values.yaml` 523~524행) | `Fail` | 돌지 않는다. 이미 있는 Service의 apply는 UPDATE다 |

세 웹훅 설정 모두 `sideEffects: None`이라 dry-run 요청에도 불린다.
웹훅이 응답하지 않을 때 보이는 모습은 다음과 같다. 코드를 읽고 판단한 것이고 클러스터에서 재현하지는 않았다.

- 새 커밋·새로고침: 이미 있는 리소스 전부에 dry-run을 보내 `Unknown`이 되고, 그동안 tooday-production의 자동 배포와 selfHeal이 멈춘다.
- 새 커밋 없이 Deployment만 클러스터에서 바뀜: Deployment만 dry-run을 받는다. 그 비교는 `OutOfSync`가 되고 selfHeal이 돈다.
- ALB 컨트롤러 웹훅: `Ingress`가 바뀌지 않으면 `Synced`로 남아 있다가 다음 배포 커밋에서 처음 드러날 수 있다.
- External Secrets 웹훅만 멈추고 컨트롤러는 살아 있음(차트가 둘을 다른 Deployment로 띄운다): 새 커밋이 없어도 약 1시간 안에 드러날 수 있다. 컨트롤러가 `refreshInterval`(우리는 1시간)마다 `ExternalSecret`의 `status.refreshTime`을 고쳐 `resourceVersion`이 바뀐다
  (external-secrets `helm-chart-3.0.0` `pkg/controllers/externalsecret/externalsecret_controller.go` 412·827행). 웹훅 규칙은 `externalsecrets`만 보고 `externalsecrets/status`는 보지 않아 이 갱신은 웹훅이 멈춰도 된다.
- External Secrets 웹훅과 컨트롤러가 모두 멈춤: `status.refreshTime`이 바뀌지 않아 ALB 컨트롤러 웹훅과 같이 다음 배포 커밋에서 처음 드러날 수 있다.
- 웹훅이 살아난 뒤: `Unknown`에서는 캐시를 쓰지 않으므로 다음 비교에서 풀린다.

이미 떠 있는 파드에는 영향이 없다. `deployment.md`에 이 증상을 적는다.

### 6. 문구와 문서

- `scripts/ci/argocd-support.ts` `commitErrors`: "릴리스 태그의 사본에는 그 뒤 마이너 일정이 없어"는 v3.5.13에서는 맞지만 v3.6.7 태그의 표에는 v3.7~v4.0 행이 있어 거짓이다. "없을 수 있어"로 고친다. 판정 동작은 바꾸지 않는다.
- `docs/operations/deployment.md`: "Argo CD 버전"·"Argo CD 지원 기간" 절의 지금 값과 차트 행 번호, 최신 마이너와 최신이 아닌 마이너에서 차트가 늦는 이유, kustomize 문장의 Argo CD 버전, 동기화 설정 문단의 Server-Side Diff.

### 건드리지 않음

`.github/workflows/test.yml`(2절), `deploy/argocd/*.yaml`(5절), T212·T214·T216·T218 검사, `scripts/ci/pinned-argocd-release-schedule.ts`(3.6 판정에 필요한 3.8·3.9 행이 있다),
`addons.tf`와 `tests/chart_versions.tftest.hcl`(T229 자리이고 바인딩 run은 버전을 적지 않는다), `kubernetes_version`(1.37은 다음 후보), `scripts/local-cluster.sh`,
`argocd-support` 테스트의 v3.5 고정 입력(함수 동작 예시다).

차트만 올리거나 태그만 올린 경우는 지금도 CI가 잡지 못한다. 다음 후보 "구성요소 버전 바인딩"의 일이다.

## 완료 기준

- [x] `argocd_chart_version` 기본값 10.20.12, `argocd-values.yaml` `global.image.tag` v3.6.7.
- [x] 두 차트를 쿠버네티스 1.36으로 렌더해, 새 렌더의 Argo CD 이미지가 모두 v3.6.7이고 종류·이름 목록 차이가 모두 설명된다.
- [x] 변이 셋(패치 없는 태그, `set`으로 태그 덮기, 문구 되돌리기)이 각각 지원 기간 검사·terraform 테스트·bun 테스트를 실패시킨다.
- [x] `deployment.md`에 3.5.13·10.11.7이 "지금" 값으로 남지 않는다.
- [x] 임시 커밋을 되돌렸고 Test·Security 워크플로가 초록이다.

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터)**: tooday(load28/tooday) 개선 회차 75회차 PR1 개발 세션입니다. 태스크 T228: Argo CD 3.5 → 3.6. 보고와 PR 코멘트는 한국어 존댓말로 씁니다.
>
> [중략]
>
> 1. 노트와 원문을 확인한 뒤 이 thread에 "설계 동의" 또는 근거가 있는 이견을 먼저 보고합니다. 동의하면 답을 기다리지 말고 구현합니다. 이견이면 그 부분만 멈추고 나머지를 진행합니다. 코디네이터가 아키텍처에 중계합니다.
> 2. 최신 main에서 브랜치를 만들어 구현하고 PR을 엽니다. External Secrets와 ALB 컨트롤러 차트의 검증 웹훅 대상과 failurePolicy는 아키텍처가 확인하지 못한 부분이라, 차트 원문으로 직접 확인해 적습니다.
> 3. PR을 열면 바로 PR 번호를 보고하고, CI 결과까지 확인해 다시 보고한 뒤 멈춥니다. 리뷰와 머지는 별도 리뷰 세션이 합니다.
>
> 동시에 T229(metrics-server 0.9)가 다른 세션에서 진행됩니다. deployment.md의 93·97~98행과 addons.tf, chart_versions.tftest.hcl은 T229 자리이니 건드리지 않습니다. 나중에 머지되는 쪽이 main을 머지 커밋으로 받고(force-push 금지) index.md 행을 번호순으로 둡니다.
>
> [중략]

> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> 노트의 버전·해시·행 번호는 원문과 모두 맞았고, 최신 차트는 10.20.12, 최신 패치는 v3.6.7 그대로입니다. 노트에 없던 점은 셋이고, 설계는 그대로 둡니다.
>
> - **검증 웹훅:** External Secrets 3.0.0은 `ExternalSecret`, ALB 컨트롤러 3.8.0은 `Ingress`의 수정 요청을 검증합니다. 둘 다 `failurePolicy: Fail`이라, 웹훅이 응답하지 않으면 비교가 실패해 자동 동기화가 멈춥니다.
> - **마이그레이션 Job:** Sync 훅은 비교 대상에서 빠집니다. 그래서 새 비교 방식이 Job의 불변 필드에 걸리지 않습니다.
> - **차트 렌더 차이:** 알림 컨트롤러의 ClusterRole과 ClusterRoleBinding이 기본값에서 빠집니다. 차트 README의 업그레이드 절에는 없는 변경이라, CI 임시 커밋으로 렌더해 확인하고 태스크 문서에 적겠습니다.

> **Claude(코디네이터, 리뷰 전달)**: #244 리뷰 결과입니다(근거는 PR 리뷰 코멘트). 필수 1건, 권장 2건이고 모두 문서 문장입니다.
> - R1(필수): Argo CD는 비교 결과를 캐시해서, 새 커밋이나 새로고침이 없으면 바뀐 리소스만 다시 확인한다는 지적입니다. 웹훅이 멈춰도 앱이 Synced로 남아 있다가 다음 배포 커밋에서 처음 Unknown이 될 수 있으니, 자동 배포와 selfHeal이 멈춘다는 문장을 Unknown이 된 동안으로 한정해 달라고 합니다. deployment.md 286~288행, T228 문서 5절, PR 설명이 해당합니다.
> - S1(권장): 알림 컨트롤러 ClusterRole이 빠져도 영향이 없는 이유는 argocd 네임스페이스의 Role이 남기 때문이라는 문장을 더하기.
> - S2(권장): API 서버 부하 증가와 checksum/cm 주석 차이를 적기.
> 각 지적을 원문으로 확인해 동의나 이견을 보고해 주세요. 동의한 것은 반영하고, 무엇을 왜 반영했는지 PR 코멘트로 남긴 뒤 head 커밋을 보고하면 됩니다.

> **Claude(개발)**: 리뷰 지적 셋 모두 동의하고 반영했습니다. R1은 원문을 확인하다가 한 가지를 보탰습니다.
>
> - **R1:** v3.6.7 `useDiffCache`와 `diffArrayCached`가 리뷰 설명과 같습니다. 멈춤을 "dry-run이 실패해 `Unknown`이 된 동안"으로 한정하고, dry-run을 언제 보내는지 적었습니다.
> - **R1에 보탠 점:** 새 커밋이 없어도 External Secrets 웹훅 장애는 드러날 수 있습니다. 컨트롤러가 `refreshInterval`(1시간)마다 `ExternalSecret`의 상태를 고쳐 `resourceVersion`이 바뀌기 때문입니다. `Ingress`는 리뷰 말대로 다음 배포까지 `Synced`로 남을 수 있습니다. 코드로 판단한 것이고 클러스터에서 재현하지는 않았습니다.
> - **S1:** argocd 네임스페이스의 Role과 RoleBinding이 남아 권한을 준다는 근거를 더했습니다.
> - **S2:** API 서버 부하 증가와 `checksum/cm` 주석 차이를 더했습니다.

> **Claude(코디네이터)**: 아키텍처가 R1에 동의했고, 한 가지를 보태 달라고 했습니다. "다음 배포 커밋에서 처음 드러날 수 있다"는 Ingress에는 맞지만 ExternalSecret은 새 커밋 없이도 약 1시간 안에 Unknown이 될 수 있으니 둘을 나눠 적자는 내용입니다.
> - 이유: ESO 컨트롤러가 refreshInterval(운영 1시간)마다 ExternalSecret 상태에 갱신 시각을 써 resourceVersion이 바뀌고, Argo CD가 다음 주기 비교에서 다시 확인합니다.
> - 아키텍처가 든 근거: external-secrets helm-chart-3.0.0 externalsecret_controller.go 412·827행, argo-cd v3.6.7 util/argo/diff/diff.go diffArrayCached, deploy/k8s/overlays/production/external-secret.yaml 11행. 코드로 판단했고 재현은 하지 않았습니다.
> 원문으로 확인해 맞으면 R1과 함께 반영하고, 이견이 있으면 보고해 주세요.

> **Claude(코디네이터)**: 리뷰가 아키텍처의 보충(ExternalSecret은 약 1시간 안에 Unknown이 될 수 있음)을 원문과 맞다고 확인했고, 조건 하나를 함께 적어 달라고 했습니다. ESO 컨트롤러는 살아 있고 웹훅만 멈춘 경우라는 조건입니다. 둘 다 멈추면 갱신 시각이 바뀌지 않아 Ingress처럼 다음 배포 커밋에서 드러날 수 있습니다. 리뷰가 든 근거: External Secrets 3.0.0 externalsecret_controller.go 412·827행, argo-cd v3.6.7 gitops-engine/pkg/cache/cluster.go 1801~1806행. 확인해 R1과 함께 반영해 주세요.

## 작업 로그

- 2026-12-22: 위 원문을 공개 저장소 git 읽기로 받아 확인했다(argo-cd 태그 v3.5.13·v3.6.6·v3.6.7, argo-helm gh-pages와 태그 argo-cd-10.11.7·argo-cd-10.20.12, external-secrets 태그 helm-chart-3.0.0, eks-charts `2070443`).
- 2026-12-22: 로컬 `bun test ./scripts/ci/argocd-support.test.ts ./scripts/ci/check-argocd-support.test.ts` 109개 통과. 고정한 일정표로 CLI를 돌려 2026-12-22에 eol(마감 2027-08-03)·oldest(마감 2027-05-04) 모두 통과,
  oldest는 2027-05-03 통과·2027-05-04 실패를 확인했다.
- 2026-12-22: PR #244 CI 임시 커밋(`436b3bd`, terraform job 157216396055, 러너에 있던 Helm v4.3.3)에서 차트 10.11.7(태그 v3.5.13)과 10.20.12(지금 `argocd-values.yaml`)를
  `helm template --kube-version 1.36.0`으로 렌더했다. 새 렌더의 Argo CD 이미지 8곳이 모두 `v3.6.7`이고 `v3.6.6`은 한 곳도 없다. Dex `v2.46.1`·Redis `8.6.4-alpine`은 같다. 차이 목록은 3절에 있다. 임시 단계는 되돌렸다.
- 2026-12-22: 변이 셋이 모두 실패했다.

  | 변이 | 결과 |
  | --- | --- |
  | `argocd-values.yaml` 태그를 `v3.6`으로 | 지원 기간 검사가 "v<주>.<부>.<패치> 꼴의 정확한 Argo CD 릴리스 태그여야 한다"로 실패(로컬) |
  | `addons.tf` `helm_release.argocd`에 `set`으로 `global.image.tag = v3.6.6` | terraform 테스트 `argocd_values_come_only_from_values_file` 실패, 나머지 11개 통과(CI). 되돌리면 12개 통과 |
  | `commitErrors` 문구를 "일정이 없어"로 되돌림 | bun 테스트 3개 실패(로컬) |
- 2026-12-22: 리뷰(PR #244 리뷰 코멘트) R1·S1·S2 반영. 비교 캐시(`useDiffCache`·`diffArrayCached`), 알림 컨트롤러 Role·RoleBinding, `ExternalSecret` 상태 갱신을 원문에서 확인했다. 문서만 바꿨다.
- 2026-12-22: T229(#243)가 먼저 머지되어 main을 머지 커밋으로 받았다. 충돌은 `index.md` 행뿐이고 T228·T229 순서로 두 행을 남겼다. `deployment.md`는 합친 문장을 읽어, metrics-server의 "차트가 따라오면 덮어쓰기를 지운다"는 규칙이 Argo CD에는 걸리지 않음을 확인했다(그 문단이 Argo CD는 "Argo CD 버전" 절을 따른다고 적고, 그 절의 규칙 2는 태그를 항상 적는다).
