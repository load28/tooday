# T229 — metrics-server를 의존성 CVE 수정이 든 0.9.2로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-21
- 완료: 2026-12-21

## 배경

`deploy/terraform/addons.tf`의 `helm_release.metrics_server`는 차트 3.13.1(metrics-server 0.8.1)이다. T222가 3.14.0을 고르지 않은 이유는 0.9.x가
쿠버네티스 1.34 이상만 지원하고 그때 클러스터가 1.33이었기 때문이다. T226에서 1.36이 되어 이 제약이 없어졌고, 0.9.2에는 의존성 CVE 수정이 있다.
75회차 아키텍처 설계가 이 태스크로 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE6oFGNgyHFEnLka5Nh8BcqN/working-notes.md`).

### 근거 (2026-12-21에 원문을 직접 받아 확인)

원문은 따로 적지 않으면 kubernetes-sigs/metrics-server 저장소다.

| 조건 | 원문 | 내용 |
| --- | --- | --- |
| 차트 | gh-pages `9faf69e` `index.yaml` | 가장 새 차트 3.14.0, appVersion 0.9.0, `kubeVersion` 없음, digest `c2ca1185c01e6e7f53dd1b7d131f0c9b3fa50e003ed068b784563a1b5a3422a1`. 0.9.1·0.9.2를 담은 차트는 없다 |
| 최신 패치 | `git ls-remote --tags` | v0.9 태그는 v0.9.0·v0.9.1·v0.9.2 |
| 쿠버네티스 호환 | `v0.9.2` `README.md` "Compatibility Matrix" 75행 | "0.9.x \| `metrics.k8s.io/v1beta1` \| 1.34+". `go.mod`의 `k8s.io/*`는 v0.36.8이다 |
| 0.9.0 뒤 수정 | `git log v0.9.0..v0.9.2` | `12a535a` "bump dependencies for CVE fixes", `9554ed9` go 1.26.12, `bcdfc47`·`a5ddb3c` openapi 의존성, `e72524d` go 1.26.10과 의존성. 커밋은 어떤 CVE인지 적지 않는다 |
| 태그 덮어쓰기 안내 | `metrics-server-helm-chart-3.14.0` `charts/metrics-server/README.md` 26행 | "Image tag, will override the default tag derived from the chart app version." |
| `v` 접두 | 같은 태그 `charts/metrics-server/templates/_helpers.tpl` 77~79행 | `default (printf "v%s" .Chart.AppVersion) .Values.image.tag` — 기본 태그에는 `v`를 붙이고 덮은 태그는 그대로 쓴다 |
| 매니페스트 차이 | `git diff v0.9.0 v0.9.2 -- manifests cmd` | 이미지 이름(스테이징 레지스트리 주소)과 태그뿐. `cmd`는 차이가 없다 |
| 공개 레지스트리 | kubernetes/k8s.io `main` `registry.k8s.io/images/k8s-staging-metrics-server/images.yaml` | v0.9.2 = `sha256:4d9d1c00911c693b5c17f5306c76955822a9c4b822ae6e8d37ff6829b5eadbd1` |

### 차트 3.13.1 → 3.14.0 대조

`git diff metrics-server-helm-chart-3.13.1 metrics-server-helm-chart-3.14.0 -- charts/metrics-server`

| 변경 | 우리 릴리스 |
| --- | --- |
| `namespaceOverride` 추가. 템플릿의 `.Release.Namespace`가 이 값의 기본값이 된다 | 설정하지 않아 `kube-system` 그대로다 |
| `hostUsers` 추가 | 설정하지 않아 렌더되지 않는다 |
| aggregated-reader ClusterRole 이름이 `name`에서 `fullname`으로 바뀜 | 릴리스 이름이 `metrics-server`라 `fullname`도 `metrics-server`다. 이름이 같다 |
| cert-manager `Issuer`·`Certificate`의 주석·라벨 | `tls.type`이 기본값이라 쓰지 않는다 |

### 동작 변화 0.8.1 → 0.9

- 준비 상태(`de08860`): `Storage.Ready()`가 노드 지표나 파드 지표 하나만 있어도 참이던 것을 둘 다 있어야 참으로 바꿨다. 커밋은 전에는 파드 지표 없이도
  준비 상태가 되어 "kubectl top pods and HPA to silently return empty results"였다고 적는다. bff와 web의 HPA는 CPU 사용률(파드 지표)로 늘고 줄므로
  지표를 줄 수 없는 metrics-server Pod이 트래픽을 받지 않는 쪽으로 바뀐다. 차트의 readinessProbe는 `/readyz`이고 `metric-storage-ready` 검사가 이 값을 본다
  (`pkg/server/server.go` 149행).
  - 범위: 새 조건은 `len(s.pods.prev) != 0`(`pkg/storage/storage.go` `podReady`)이라 파드 지표가 하나라도 있으면 준비 상태다. 일부 파드의 지표만 빠진 경우는 전과 같다.
  - `terraform apply`: 파드 지표가 전혀 모이지 않으면 0.8.1에서는 성공하던 apply가 0.9에서는 준비를 기다리다 실패한다. 차트 기본값이 `replicas: 1`
    (`values.yaml` 81행)이고, 공급자 기본값이 `wait` true·`timeout` 300초(terraform-provider-helm v3.3.0 `docs/resources/release.md` 59·64행)이며,
    Helm은 준비된 파드 수가 기대 수에 이를 때까지 기다리기 때문이다(helm v3.20.2 `pkg/kube/ready.go` 290~307행). 새로 설치한 경우에는 그동안 노드 지표를 포함한
    metrics API 전체가 응답하지 않는다. 이 항목은 기본값과 코드에서 끌어낸 결론이고 클러스터에서 실측하지 않았다.
- 로그: 준비되지 않은 노드의 수집 실패 로그 수준을 낮추고(`7503a8e`), `logtostderr`에서도 `stderrthreshold`를 지킨다(`d29ab9c`). 이 로그를 읽는 코드가 없다.
- 플래그: `git diff v0.8.1 v0.9.2 -- cmd/metrics-server/app/options`에 차이가 없다.

### 이미 만든 클러스터의 순서

`helm_release.metrics_server`는 `depends_on = [module.eks]`라 같은 apply에서 제어 평면과 노드 그룹이 먼저 올라간다. 1.33 클러스터는 한 마이너씩 올리므로
(deployment.md "클러스터 쿠버네티스 버전 올리기") 첫 단계의 1.34가 된 뒤에 0.9.2가 설치되고, 0.9.x의 1.34+를 만족한다.

## 작업 내용

목적 하나: metrics-server를 0.9 최신 패치로 올린다.

1. `deploy/terraform/addons.tf`: 차트 `3.14.0`, `values`로 `image.tag = "v0.9.2"`. 차트만 올리면 0.9.0이 설치되어 CVE 수정이 빠진다.
   변수가 아니라 리터럴로 둬서 tfvars로 덮지 못하게 한다(T224의 Argo CD 태그와 같은 이유).
2. `deploy/terraform/tests/chart_versions.tftest.hcl`: `metrics_server_values_only_pin_image_tag` run(plan). `values`가 하나이고, 내용이 `image.tag` 하나뿐이고,
   태그가 `v<주>.<부>.<패치>` 꼴이고, `set`·`set_list`·`set_sensitive`가 null이다. 차트가 덮은 태그에는 `v`를 붙이지 않아, `v`를 빠뜨리면 없는 이미지를,
   넓은 태그를 쓰면 움직이거나 없는 이미지를 가리킨다. 버전 숫자는 테스트에 다시 적지 않는다.
3. `docs/operations/deployment.md` "클러스터 애드온 차트 버전 (T222)" 목록: 차트 appVersion이 최신 패치보다 낮을 때 태그를 덮는 조건 셋과 덮어쓰기를 지우는 때, CI가 보는 것과
   사람이 보는 것. `useChartVersion` 예시는 버전을 적지 않는 문장으로.

하지 않은 것: 다른 `helm_release`, Argo CD(같은 회차 T228), TFLint 정책, `scripts/local-cluster.sh`(최신 매니페스트를 받는 문제는 다음 후보), HPA 매니페스트.

CI가 잡지 못하는 것: 차트와 덮은 태그의 마이너가 서로 다른 경우, 그 태그의 이미지가 레지스트리에 있는지. 사람이 확인한다(deployment.md).

## 완료 기준

- [x] CI 임시 커밋: 두 차트 렌더 차이가 차트·버전 라벨과 이미지뿐이고 리소스 이름과 인자가 같다
- [x] CI 임시 커밋: 변이가 모두 새 run을 실패시키고 기존 argocd run은 통과한다
- [x] CI: PR에 걸리는 모든 job 초록, 임시 커밋 되돌림

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> 원문을 다시 확인한 결과이고, 값은 모두 노트와 같습니다.
>
> - **차트:** gh-pages 9faf69e의 최신은 3.14.0(appVersion 0.9.0, digest c2ca1185…22a1)이고 0.9.2를 담은 차트는 아직 없습니다. 그래서 태그 덮어쓰기와 tftest run이 필요합니다.
> - **태그:** v0.9.2가 최신이고, v0.9.0과의 `manifests` 차이는 이미지 이름과 태그뿐입니다. `cmd` 차이는 없습니다.
> - **호환:** v0.9.2 README가 "0.9.x | 1.34+"로 적어 1.36을 허용합니다.
> - **이미지:** k8s.io의 images.yaml에 v0.9.2가 sha256:4d9d1c00…adbd1로 올라가 있습니다.
>
> 작업 환경에서 registry.k8s.io에는 접속할 수 없습니다. 이미지가 실제로 있는지는 차트 렌더 비교와 함께 CI 임시 커밋으로 확인하겠습니다.

> **Claude(코디네이터, 리뷰 전달)**: #243 리뷰 결과입니다(근거는 PR 리뷰 코멘트). 코드와 테스트에는 지적이 없고, 문서에 필수 1건과 권장 2건이 있습니다.
> - R1(필수): deployment.md 103행은 차트가 "덮은 태그 이상"이면 덮어쓰기를 지우라고 하는데, 100행은 "최신 패치보다 낮으면" 덮으라고 해서 어긋난다는 지적입니다. 차트 0.9.3, 최신 0.9.4일 때 103행을 따르면 수정이 빠집니다. 지우는 조건을 "최신 패치와 같으면"으로 맞추자는 제안입니다.
> - S1(권장): 105~106행의 CI 설명에 set·set_list·set_sensitive가 null인지도 본다는 점과, set_wo·postrender는 보지 않는다는 점을 적기.
> - S2(권장): T229 문서에 readiness 변화의 결과를 적기. 파드 지표가 전혀 없으면 terraform apply가 기다리다 실패하고, 하나라도 있으면 준비 상태가 된다는 내용입니다. apply 실패는 기본값에서 끌어낸 결론이고 실측하지 않았다고 하니, 적는다면 그 구분도 남겨 주세요.
>
> 각 지적을 원문으로 확인해 동의나 이견을 보고해 주세요. 동의한 것은 반영하고, 무엇을 왜 반영했는지 PR 코멘트로 남긴 뒤 head 커밋을 보고하면 됩니다.

## 작업 로그

- 2026-12-21: 위 근거 원문을 metrics-server 저장소 git과 kubernetes/k8s.io `images.yaml`에서 직접 받아 확인했다.
- 2026-12-21: CI 임시 커밋(되돌림, 스크립트와 출력은 개발 노트 폴더 `T229-measure.sh.txt`·`T229-measure.out.txt`)으로 측정했다. 그 실행에서 PR에 걸리는 job 7개가 모두 초록이었다.
  - 레지스트리: `registry.k8s.io/metrics-server/metrics-server:v0.9.2` 매니페스트 요청이 200이고 digest가 `images.yaml`과 같은 `sha256:4d9d1c00…adbd1`이다.
  - 렌더: helm v4.3.3 `helm template --kube-version 1.36.0`으로 차트 3.13.1과 차트 3.14.0 + `image.tag: v0.9.2`를 비교했다. 리소스 9개의 종류·네임스페이스·이름과
    metrics-server 인자 5개가 같다. 차이는 `helm.sh/chart`(3.13.1 → 3.14.0), `app.kubernetes.io/version`(0.8.1 → 0.9.0), 이미지(v0.8.1 → v0.9.2)뿐이다.
    `app.kubernetes.io/version` 라벨은 차트 appVersion을 쓰므로 덮은 태그와 달리 0.9.0으로 보인다. 값을 주지 않은 차트 3.14.0의 이미지는 v0.9.0이었다.
  - 변이: `addons.tf`를 하나씩 바꿔 `terraform test -filter=tests/chart_versions.tftest.hcl`을 돌렸다. 바꾸지 않은 경우는 9개 run이 통과했고, 변이 11개는 모두 새 run만
    실패시켰다(`argocd_values_come_only_from_values_file`은 모두 통과).

    | 변이 | 실패한 assert |
    | --- | --- |
    | 태그 `0.9.2`, `v0.9`, `latest`, `v0.9.2-rc.1` | 태그 꼴 |
    | `values` 삭제 | `values` 개수(null이라 `length` 오류). 뒤 run은 건너뛰어 실행되지 않았다 |
    | `values`에 `replicas` 추가, `image`에 `repository` 추가 | `image.tag` 하나뿐 |
    | `values` 두 번째 항목 추가 | `values` 개수 |
    | `set`·`set_sensitive`로 `image.tag`, `set_list`로 `args` 추가 | `set`·`set_list`·`set_sensitive` null |
- 2026-12-21: 리뷰 R1·S1·S2를 원문으로 확인하고 모두 반영했다. 문서만 바꿨다. deployment.md의 덮어쓰기를 지우는 조건을 덮는 조건의 반대(최신 패치와 같을 때)로 맞추고,
  CI가 `set`·`set_list`·`set_sensitive`를 보고 `set_wo`·`postrender`는 보지 않는다는 것을 적었다. 이 문서에는 준비 상태 변화의 범위와 apply에 주는 결과를 적었다.
