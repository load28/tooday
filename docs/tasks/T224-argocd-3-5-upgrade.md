# T224 — Argo CD를 지원 중이고 클러스터 버전(1.33)에서 시험된 3.5로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-21
- 완료: 2026-12-21

## 배경

`deploy/terraform/variables.tf`의 `argocd_chart_version` 기본값 9.1.5는 argo-helm 차트로 Argo CD v3.2.1을 설치한다. 73회차 아키텍처 설계가 이 태스크로 정했다.

| 근거 | 원문·내용 |
| --- | --- |
| argo-cd v3.6.7 `docs/developer-guide/release-process-and-cadence.md` 53~55행 | "Only the three most recent minor versions are eligible for patch releases. Versions older than the three most recent minor versions are considered EOL and will not receive bug fixes or security updates." |
| argo-cd 태그(`git ls-remote`, 2026-12-21) | 최신 마이너 3.6(v3.6.7까지). 지원 중인 마이너는 3.4·3.5·3.6이고 3.2는 EOL이다 |
| argo-cd v3.6.7 `docs/operator-manual/tested-kubernetes-versions.md` | 3.6 → v1.37, v1.36, v1.35, v1.34 / 3.5 → v1.36, v1.35, v1.34, v1.33 / 3.4 → v1.35, v1.34, v1.33, v1.32 |
| `deploy/terraform/variables.tf` `kubernetes_version` | 기본값 1.33 |

지원 중이면서 Tested versions에 1.33이 있는 마이너는 3.4·3.5다. 그중 가장 새 마이너인 3.5를 고른다(3.5는 다음 목표 쿠버네티스 1.36도 시험한다).
3.6은 1.33을 시험하지 않는다.

## 작업 내용

목적 하나: Argo CD를 3.5의 최신 패치로 올리고, CI의 kustomize를 그 Argo CD가 쓰는 버전으로 맞춘다.

### 1. 버전 고르기 — 차트 10.11.7 + 이미지 태그 v3.5.13

argo-helm `index.yaml`(gh-pages 브랜치, `generated: 2026-12-15T23:22:49Z`)에서 argo-cd 차트를 읽었다.

| 차트 | appVersion | kubeVersion | created | digest |
| --- | --- | --- | --- | --- |
| 9.1.5(지금) | v3.2.1 | `>=1.25.0-0` | 2025-11-30T19:00:18Z | `0722459b3afd6c2d3d8be7954805e00bdfae2c48f4c33255752711565408935e` |
| 10.11.7(appVersion v3.5.x 마지막) | v3.5.7 | `>=1.25.0-0` | 2026-11-03T14:44:04Z | `9f24a574ead97a1a68af447ab2678073c5e16a98ff9385aee766daf74361f04e` |
| 10.12.0 | v3.6.0 | `>=1.25.0-0` | 2026-11-04T09:10:28Z | |

10.12.0 이후 차트는 모두 appVersion v3.6.x다. argo-helm은 upstream 최신 버전만 지원한다(아래 표). 그런데 argo-cd 저장소의 3.5 최신 패치는 v3.5.13(2026-12-15, 커밋 `f06be9c`)이다.
v3.5.7 이후 3.5 브랜치에 보안 수정이 들어갔다: `fix: security fixes for 7 advisories (cherry-pick for 3.5) (#31238)`(3.5.9), `fix(security): coordinated security fixes (release-3.5)`(#31764, 3.5.13),
`fix(deps): upgrade dlclark/regexp2 ... (CVE-2026-77299)`(3.5.8). 차트 10.11.7만 쓰면 이 수정이 빠진다.

그래서 차트 10.11.7을 쓰고 이미지 태그를 차트 values `global.image.tag`로 v3.5.13에 고정한다.

| 근거 | 원문 |
| --- | --- |
| argo-helm `README.md` "Version Support Policy"(main `173e7c7`, 2026-12-21) | "Consequently, **we do not provide bug fixes or security patches for older versions.** Our official support is limited to **the latest version of the upstream projects** only." |
| 같은 README "For Users Unable to Upgrade" | "> This doesn't work all the time. We strongly recommend upgrading Helm Chart to the latest version." / "1. Upgrade Helm Chart to the latest version for your minor version. e.g: If you used `v8.2.0`, update to `v8.2.6`, the latest version of `v8.2.x`." / "2. Override the image tag (`.global.image.tag`) to use a specific version." |

- 이 절의 두 단계가 이 태스크의 방법이다. 예는 차트 버전의 마이너(v8.2.x)를 들지만, 여기서는 Argo CD 마이너를 3.2에서 3.5로 바꾸므로 `appVersion`이 v3.5.x인 마지막 차트(10.11.7)로 적용한다.
- "This doesn't work all the time"이 아래 실측(두 태그 사이 차이 확인)과 `deployment.md` 규칙 4(받아들이는 조건)를 두는 이유다.
- 같은 정책에 따라 차트 10.11.7 자체(템플릿·차트가 고른 Dex·Redis 이미지)는 argo-helm의 수정을 더 받지 않는다. 보안 수정을 받는 것은 Argo CD 이미지(v3.5.13)뿐이다.

- 차트 README(10.11.7) `global.image.tag`: "Overrides the global Argo CD image tag whose default is the chart appVersion".
  `templates/_common.tpl` 37~39행 `argo-cd.defaultTag`는 `default .Chart.AppVersion .Values.global.image.tag`다. Argo CD 이미지를 쓰는 템플릿(server·repo-server 둘·
  application-controller(Deployment·StatefulSet)·applicationset·notifications·commit-server·dex initImage·redis-secret-init Job)과 `app.kubernetes.io/version` 라벨(45행)이 이 값을 쓴다.
- 덮어써도 되는 근거(실측, argo-cd 저장소 태그 비교):
  - `git diff v3.5.7 v3.5.13 -- manifests/crds`: 차이 없음.
  - `manifests/install.yaml` 차이: 이미지 `v3.5.7`→`v3.5.13` 8곳과 `argocd-ssh-known-hosts-cm`에 `ssh.bitbucket.org`·`[altssh.bitbucket.org]:443` 키 6줄 추가뿐이다.
    차트 10.11.7 `values.yaml` 526~528행에 `ssh.bitbucket.org` 키는 이미 있다. `[altssh.bitbucket.org]:443`은 없지만, 우리 Application은 HTTPS GitHub 저장소만 쓰므로 닿지 않는다.
  - 차트 10.11.7 `templates/crds/` 세 CRD의 `spec`이 v3.5.13 `manifests/crds/*-crd.yaml`의 `spec`과 같다(템플릿 줄을 지우고 YAML로 비교).
- 이미지 태그는 새 변수가 아니라 `addons.tf` `helm_release.argocd`의 values 리터럴이다. tfvars로 덮을 수 있는 버전 변수를 하나 더 만들지 않기 위해서다(코디네이터 판단).
  리터럴이라 validation을 두지 않는다.
- 차트 `kubeVersion` `>=1.25.0-0`은 1.33을 허용한다. 차트는 CRD를 `templates/crds/`에 두고 `crds.install: true`(기본)로 설치·업그레이드한다.

기각한 대안

- 차트 10.11.7만(v3.5.7): 위 보안 수정이 빠진다.
- 3.6(차트 10.20.12, v3.6.6): Tested versions가 v1.37~v1.34라 지금 1.33이 범위 밖이다. 쿠버네티스 버전 올림과 묶이면 회차 분리 원칙과도 어긋난다.

### 2. kustomize 5.8.3

argo-cd v3.5.13 `hack/tool-versions.sh` 22행 `KUSTOMIZE_VERSION=5.8.3`이다(v3.5.7은 `kustomize5_version=5.8.1`, v3.2.1은 `kustomize5_version=5.7.0`. 변수 이름이 바뀌었다).
sha256 `cb9e31198d3f63b44848bd0afc4c8efc56e6cfef9c93a4a39a211940e6decd61`은 두 곳의 값이 같다: kustomize 릴리스 `kustomize/v5.8.3` `checksums.txt`의
`kustomize_v5.8.3_linux_amd64.tar.gz`, argo-cd v3.5.13 `hack/installers/checksums/kustomize_5.8.3_linux_amd64.tar.gz.sha256`.
`.github/workflows/test.yml` checks job의 `KUSTOMIZE_VERSION`·`KUSTOMIZE_SHA256`을 바꾼다.

### 3. 차트 업그레이드 노트(9.1.5 → 10.11.7)

차트 10.11.7 README "Changelog" 절("Highlighted versions provide information about additional steps that should be performed by user when upgrading to newer version")에서 9.1.5보다 크고 10.11.7 이하인 항목은 10.0.0 하나다.

| 항목 | 내용 | 우리 영향 |
| --- | --- | --- |
| 10.0.0 | `global.networkPolicy.create` 기본 `false`→`true`, "to align with the upstream manifests" | 클러스터는 VPC CNI `enableNetworkPolicy = "true"`(`main.tf` 60행)로 NetworkPolicy를 집행한다. 차트가 argocd namespace에 컴포넌트별 정책을 만든다. upstream `install.yaml` v3.5.13의 정책과 같은 모양이다: argocd-server는 모든 ingress 허용, repo-server·redis·dex는 Argo CD 컴포넌트에서만, controller·applicationset·notifications는 metrics·webhook 포트만. `helm_release`에 values가 없었으므로 그대로 받는다 |

### 4. Argo CD 업그레이드 노트(3.2 → 3.3 → 3.4 → 3.5) 대조

argo-cd v3.5.13 `docs/operator-manual/upgrading/overview.md`: "If you are upgrading from v1.3.0 to v1.5.2 please make sure to check upgrading details in both [v1.3 to v1.4] and [v1.4 to v1.5]".
여러 마이너를 건너뛰는 것을 막지 않고, 사이의 노트를 모두 보라고 한다. 같은 문서: "The patch release does not introduce any breaking changes."

우리 설정: Argo CD는 Terraform `helm_release`(values는 이미지 태그뿐)로 설치한다. Application은 `deploy/argocd/production.yaml` 하나이며 HTTPS GitHub 저장소의 kustomize 경로를 쓴다.
`syncOptions`는 `CreateNamespace=true`·`ServerSideApply=true`다. AppProject `deploy/argocd/project.yaml`에는 `signatureKeys`·`destinationServiceAccounts`가 없다.
ApplicationSet·SSO(Dex·OIDC)·UI 확장·플러그인·OCI 저장소·소스 하이드레이터는 쓰지 않는다.

| 노트 | 항목 | 우리 영향 |
| --- | --- | --- |
| 3.2→3.3 | ApplicationSet CRD가 클라이언트 쪽 apply 크기 제한을 넘음 | 없음. "Users upgrading Argo CD manually using `helm upgrade` are not impacted by this change". Application은 이미 `ServerSideApply=true` |
| 3.2→3.3 | 소스 하이드레이터 git notes·경로 정리 제거 | 없음. `sourceHydrator`를 쓰지 않는다(T212 검사가 거부) |
| 3.2→3.3 | 익명 Settings API 필드 축소 | 없음. 익명 접근을 켜지 않는다 |
| 3.2→3.3 | `ARGOCD_K8S_SERVER_SIDE_TIMEOUT` 추가 | 없음. `ARGOCD_K8S_TCP_TIMEOUT`을 두지 않는다 |
| 3.2→3.3 | `--self-heal-backoff-cooldown-seconds` 폐기 예정 | 없음. 두지 않는다 |
| 3.2→3.3 | Helm 3.19.2 | 없음. Helm 소스를 쓰지 않는다 |
| 3.2→3.3 | Kustomize 5.8.0(5.7.1 exec 플러그인 인자 파싱, 5.8.0 Helm 차트 namespace 전파) | 없음. exec 플러그인·`helmCharts`를 쓰지 않는다(`deploy/k8s` kustomization 검색). 5.7.0과 5.8.3의 production·local 렌더가 바이트까지 같다(작업 로그) |
| 3.2→3.3 | 헬스 체크 추가 | 없음. 해당 종류를 쓰지 않는다 |
| 3.3→3.4 | 클러스터 버전 형식 `vMajor.Minor.Patch` | 없음. ApplicationSet 클러스터 생성기를 쓰지 않는다 |
| 3.3→3.4 | `Missing` 헬스는 모든 리소스가 없을 때만 | 없음. 헬스 상태에 기대는 자동화가 없다. CI 검사(T212·T214·T216·T218·T220)는 매니페스트 정적 검사다 |
| 3.3→3.4 | gRPC 서비스 설정 DNS TXT 조회 기본 끔 | 없음 |
| 3.3→3.4 | Dex 2.45.0, go-oidc 3.17.0 | 없음. SSO를 설정하지 않는다 |
| 3.3→3.4 | OpenTelemetry 지표 이름 | 없음. Argo CD 대시보드·경보가 없다 |
| 3.4→3.5 | Helm 4.2(렌더 차이·`null` 값·OCI·`helm.version`) | 없음. Helm 소스를 쓰지 않는다(T212가 `spec.source` 키를 `repoURL`·`targetRevision`·`path`로 제한) |
| 3.4→3.5 | UI 확장 React 19 | 없음 |
| 3.4→3.5 | 이벤트 목록 gRPC 응답 타입 | 없음. gRPC 클라이언트가 없다 |
| 3.4→3.5 | 가장(impersonation)이 서버 작업까지 | 없음. 켜지 않는다 |
| 3.4→3.5 | 자격 증명 없는 SSH 저장소의 known_hosts | 없음. HTTPS 저장소다 |
| 3.4→3.5 | GnuPG → Source Integrity | 없음. `signatureKeys`를 쓰지 않는다 |
| 3.4→3.5 | repo-server mTLS, `--repo-server-strict-tls` 폐기 예정 | 없음. 두지 않는다 |
| 3.4→3.5 | 릴리스 `sbom.tar.gz` 내용 | 없음 |

CI 검사 T212(렌더 원천)·T214(동기화 설정)·T216(리소스 주석)·T218(동기화 순서)이 전제하는 동작(`ServerSideApply` 동기화 옵션, sync wave·Sync 훅, `automated`의 `prune`·`selfHeal`)에 대한 변경은
세 노트에 없다. 그래서 `deploy/argocd/*.yaml`과 검사는 바꾸지 않는다.

### 5. 문서

`docs/operations/deployment.md`

- "클러스터 애드온 차트 버전" 절 아래 "Argo CD 버전" 하위 절: 차트·이미지 태그 두 값, 고르는 규칙 여섯 가지, 이미지 태그로 덮는 조건,
  CI가 이것을 보지 않는다는 것, tfvars로 차트만 덮으면 어긋난다는 것, 이미 배포된 클러스터는 `terraform apply`로 올린다는 것.
- "BFF Pod 종료 시간" 절의 kustomize 문장: 5.8.3, 이미지 태그의 `KUSTOMIZE_VERSION`.

### 6. `tests/chart_versions.tftest.hcl`의 "9.1.5"는 바꾸지 않는다

`exact_chart_version_plans`는 변수에 정확한 버전을 넣으면 `helm_release.argocd.version`이 그 값을 그대로 쓰는지 본다. 기본값이 아니라 입력이다.
9.1.5는 index에 있는 정확한 버전이라 입력으로 여전히 맞고, 기본값을 바꿀 때마다 테스트를 고칠 이유가 생기지 않게 둔다. validation 오류 문구의 예 "9.1.5"도 형식의 예라 그대로 둔다.

### 건드리지 않음

`kubernetes_version`·`scripts/ci/pinned-kubernetes-openapi.ts`(다음 회차), 다른 차트 버전, `security.yml`, `scripts/local-cluster.sh`,
`deployment.md`의 다른 절. 차트·이미지 마이너 일치와 kustomize 버전을 CI로 지키는 검사는 다음 후보 "구성요소 버전 바인딩"으로 넘긴다(목적이 둘이 되므로).

## 완료 기준

- [x] `argocd_chart_version` 기본값 10.11.7, `helm_release.argocd` values `global.image.tag = "v3.5.13"`.
- [x] test.yml kustomize 5.8.3과 sha256. CI checks job에서 `kustomize.tar.gz: OK`·`v5.8.3`, 렌더 뒤 검사가 모두 통과한다.
- [x] CI terraform job(fmt·validate·TFLint·tftest)이 통과한다.
- [x] deployment.md 규칙이 실제 범위와 같다(CI가 보지 않는 것을 적었다).
- [x] 모든 CI가 초록이다.

## 대화 기록

> **사용자**: 다음 두회차 진행

> **Claude(개발)**: 설계 이견이 하나 있어 구현 전에 답을 기다립니다. 차트만 올려서는 Argo CD 3.5의 최신 보안 수정을 받을 수 없습니다.
>
> **근거 (Dec 21 확인)**
> - argo-helm `index.yaml`(gh-pages 사본, 12-15 생성)에서 appVersion이 v3.5.x인 마지막 차트는 **10.11.7 = v3.5.7**(11-03)입니다. 10.12.0부터는 전부 v3.6.x입니다. argo-helm은 최신 마이너만 따라가므로, 최신이 아닌 마이너는 차트로 패치를 못 받는 구조입니다.
> - argo-cd 태그의 3.5 최신 패치는 **v3.5.13**(12-15)입니다. v3.5.7 이후에 `fix: security fixes for 7 advisories`(3.5.9)와 `coordinated security fixes`(3.5.13)가 들어갔습니다. 10.11.7을 그대로 쓰면 이 수정이 빠져 T224의 목적과 어긋납니다.
> - v3.5.7→v3.5.13 사이에 `manifests/crds` 차이는 없습니다. `install.yaml` 차이는 이미지 태그와 `ssh.bitbucket.org` known_hosts 추가뿐입니다.
> - kustomize는 v3.5.13 `hack/tool-versions.sh`의 `KUSTOMIZE_VERSION=5.8.3`입니다. v3.5.7은 `kustomize5_version=5.8.1`이고, 변수 이름도 바뀌었습니다.
>
> **제안 (A)**
> - 차트 10.11.7은 그대로 쓰고, 차트 README가 문서화한 `global.image.tag`("Overrides the global Argo CD image tag whose default is the chart appVersion")로 이미지를 v3.5.13에 고정합니다.
> - 태그는 `argocd_chart_version`과 같은 모양의 변수 기본값과 validation으로 둡니다.
> - kustomize는 5.8.3으로 맞춥니다.
> - deployment.md 규칙은 "차트는 그 마이너의 마지막 차트, 이미지는 그 마이너의 최신 패치 태그, 두 마이너가 같을 것, kustomize는 그 이미지 태그의 tool-versions.sh"로 씁니다.
>
> **버린 대안**
> - (B) 설계대로 v3.5.7 차트만: 알려진 보안 수정이 빠집니다.
> - (C) 3.6으로 가기: 3.6의 Tested versions는 v1.37~v1.34라 지금 1.33이 범위 밖입니다. 쿠버네티스 버전과 묶이면 회차 분리 원칙과도 어긋납니다.
>
> A로 진행해도 될지 알려 주세요. 근거는 작업 노트(.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRELhohkQyprFzc4fEzSghWoA/working-notes.md)에 적어 두었습니다.

> **Claude(코디네이터)**: 아키텍처 판단: 제안 A로 진행하되 두 가지 수정. (1) 이미지 태그는 새 변수로 두지 말고 addons.tf argocd helm_release 안에 리터럴(values나 set)로 둔다 — tfvars로 덮을 수 있는 버전 변수 문제를 하나 더 만들지 않기 위해서, 리터럴이라 validation 불필요. (2) deployment.md 규칙에 받아들이는 조건을 넣는다: "차트 appVersion 패치와 목표 패치 사이 upstream CRD·install.yaml 차이가 이미지 태그(와 우리 설정에 닿지 않는 값)뿐일 때만 이미지 태그를 덮는다. 아니면 덮지 않고 설계부터 다시 한다." 이번 known_hosts(Bitbucket, 우리는 GitHub) 차이는 태스크 문서에 적고, deployment.md의 "kustomize5_version" 문장은 v3.5.13의 KUSTOMIZE_VERSION으로 고친다. 두 마이너 일치 CI 검사는 이 PR에 넣지 않고(목적이 둘이 됨) 다음 후보 "구성요소 버전 바인딩"으로 넘긴다. deployment.md에는 지금 CI가 이것을 보지 않는다고 정확히 쓴다. 판단 상세는 아키텍처 노트 "T224 개발 이견 판단" 절. 이대로 구현해 PR을 열고 CI 초록 후 보고하고 멈춰라.

## 작업 로그

- 2026-12-21: 위 원문을 raw.githubusercontent.com(argo-cd 태그, argo-helm gh-pages·main), github.com 릴리스(차트 10.11.7 tgz, kustomize `checksums.txt`),
  `git ls-remote`·태그 fetch로 직접 받아 확인했다. argoproj.github.io는 이 작업 환경에서 접속이 막혀 같은 내용을 게시하는 gh-pages 브랜치 사본을 읽었다.
  차트 tgz sha256은 index digest `9f24a574…f04e`와 같다.
- 2026-12-21: PR #239 CI 임시 커밋(`95b5db1`, run 50778980799, checks job 156700246231)에서 kustomize 5.7.0(sha256 `0d98f06d…5ede84` 확인)과
  5.8.3(`kustomize.tar.gz: OK`·`v5.8.3`)으로 `deploy/k8s/overlays/production`·`local`을 각각 렌더해 비교했다. 두 버전의 결과가 같다(`diff` 출력 없음).

  | 오버레이 | 줄 수 | sha256(두 버전 같음) |
  | --- | --- | --- |
  | production | 470 | `ceb16509f089495a697c633ffe4d1d9667faa99aad4c48a5809fb9c9c7f80221` |
  | local | 549 | `35877d7b460df7466682467524ef41eca4a63546bbfbc19be2fe29348195a077` |

  같은 job에서 렌더 뒤 검사(T209·T211·T216·T218·T220·T223)가 5.8.3 렌더로 통과했고, terraform job(fmt·TFLint·validate·tftest)도 통과했다. 측정 단계는 되돌렸다.
- 2026-12-21: 리뷰(PR #239 리뷰 코멘트) 반영. R1: argo-helm README "Version Support Policy"·"For Users Unable to Upgrade" 원문을 이 문서 1절 근거 표와
  `deployment.md` 규칙 3·4에 인용하고, 차트 템플릿은 argo-helm 수정을 받지 않는다는 문장을 넣었다. README 예는 차트 버전 마이너 기준이라 Argo CD 마이너에 적용하는 방식을 함께 적었다.
  S1: 규칙 1에 "가장 새 마이너"를 넣었다(결과는 3.5 그대로).
