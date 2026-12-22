# T230 — EKS 클러스터 쿠버네티스 버전을 클러스터 구성요소 문서가 모두 허용하는 1.37로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

`deploy/terraform/variables.tf`의 `kubernetes_version` 기본값은 `"1.36"`이다. T226이 1.36에서 멈춘 이유는 그때 Argo CD가 3.5라 시험 버전이 1.36까지였기 때문이다.
T228에서 Argo CD가 3.6이 되어 `docs/operations/deployment.md` "클러스터 쿠버네티스 버전 올리기"의 세 조건을 1.37이 모두 만족한다.
이 조건에는 helm 공급자가 담은 Helm의 지원 범위가 빠져 있었고, 1.36도 1.37도 그 범위 밖이다. 그래서 임시 클러스터 실측이 통과할 때만 올리기로 했다.
76회차 아키텍처 설계가 이 태스크로 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGREHqE6XNrHX6dNfQbHLpPdd7/working-notes.md`).

### 1.37을 고른 근거 (2026-12-22에 원문을 직접 받아 확인)

| 조건 | 원문 | 내용 |
| --- | --- | --- |
| EKS 지원 기간 | awsdocs/amazon-eks-user-guide `cecf8f2` `latest/ug/versioning/kubernetes-versions.adoc` 91~95행. sha256이 고정 원본(`pinned-eks-kubernetes-versions.ts`, `4a1afd7a…`)과 같아 그 파일은 바꾸지 않는다 | `` `1.37` `` / August 26, 2026 / October 1, 2026 / December 1, 2027 / December 1, 2028 |
| Argo CD 3.6 시험 버전 | argo-cd `v3.6.7` `docs/operator-manual/tested-kubernetes-versions.md` | "3.6 \| v1.37, v1.36, v1.35, v1.34" |
| External Secrets Operator 3.0.0 | `helm-chart-3.0.0` `docs/introduction/stability-support.md` 17·21행, `deploy/charts/external-secrets/Chart.yaml` 7행, `go.mod` | 표의 3.0 행 시험 버전은 1.37 하나다. "We do not do test coverage for any other kubernetes version than the ones running on our test suites." `kubeVersion: ">= 1.30.0-0"`, client-go v0.37.4 |
| AWS Load Balancer Controller 3.8.0 | `v3.8.0` `docs/deploy/installation.md` 22행, `scripts/ci_e2e_test.sh` 34행 | "AWS Load Balancer Controller v2.5.0+ requires Kubernetes 1.22+" 뒤로 상한이 없고 차트에 `kubeVersion`이 없다. 마이너별 시험표는 없고 e2e 기본 클러스터는 1.32다. 1.37에서 시험됐다는 근거는 아니고, 문서가 막지 않는다는 근거다 |
| metrics-server 0.9.2 | `v0.9.2` `README.md` 75행 | "0.9.x \| `metrics.k8s.io/v1beta1` \| 1.34+" |
| HPA가 쓰는 metrics API | kubernetes `v1.37.4` `pkg/controller/podautoscaler/metrics/client.go` 32·33행 | HPA 컨트롤러는 `metrics.k8s.io/v1beta1`을 쓴다. v1beta1만 주는 metrics-server 0.9와 맞는다 |
| EKS 관리형 애드온 | awsdocs `cecf8f2` `latest/ug/networking/managing-kube-proxy.adoc` 38행, `managing-vpc-cni.adoc` 38행, `managing-coredns.adoc` 30행 | 셋 다 1.37 행이 있다. eks-pod-identity-agent는 버전별 표를 찾지 못했고, 다른 애드온처럼 모듈의 `data "aws_eks_addon_version"`이 고른다 |
| 파드 템플릿 키 스키마 | kubernetes `v1.37.4`(`git ls-remote`로 본 프리릴리스 아닌 v1.37 최신 태그) `api/openapi-spec/v3/api__v1_openapi.json` | 2,135,483바이트, sha256 `d09ab224a98fb9c0e7fd128b6f395f66b23d43b6635272109dcaaafc4a3dd9c9`. v1.36.8과 비교해 `io.k8s.api.core.v1.PodSpec`에 `evictionResponders`가 늘었고 `Container`는 같다. 빠진 키는 없다 |

### 1.36 → 1.37 변경과 매니페스트 대조

| 원문 | 변경 | 우리 저장소 |
| --- | --- | --- |
| kubernetes/website `49972e7` `content/en/docs/reference/using-api/deprecation-guide.md` | 가장 새 절이 v1.32. 1.37에서 제거된 API가 없다 | 쓰는 apiVersion은 T226 대조와 같다 |
| awsdocs `cecf8f2` `latest/ug/versioning/kubernetes-versions-standard.adoc` "Kubernetes 1.37" | `SELinuxMount` 기본 켜짐: `seLinuxOptions`를 쓰는 파드가 `seLinuxMount: true`인 CSI 볼륨을 나눠 쓸 때 | 볼륨은 `emptyDir`뿐이고 `seLinuxOptions`가 없다 |
| 같은 절 | EKS Auto Mode NodePool의 `consolidationPolicy` 기본값 변경 | Auto Mode를 쓰지 않는다 |
| 같은 절 | kubelet: 폐지된 cAdvisor 플래그가 있으면 시작하지 않음, 지표 셋 제거, `eventRecordQPS: 0`이 제한 없음을 뜻함, 시작할 때 설정을 로그로 남김 | 노드는 EKS 최적화 AMI이고 kubelet 인자를 주지 않는다. 그 지표를 읽는 곳이 없다 |
| 같은 절 | `HPAScaleToZero` 기본 켜짐, HPA tolerance GA | bff·web HPA는 `minReplicas: 2`와 CPU 지표를 쓰고 tolerance를 두지 않는다 |
| kubernetes `CHANGELOG/CHANGELOG-1.37.md` "Urgent Upgrade Notes" | `scheduling.k8s.io/v1alpha2` 삭제 | 쓰지 않는다 |

### helm 공급자가 담은 Helm의 지원 범위

- lock의 hashicorp/helm 3.3.0(지금 최신)은 `go.mod`에서 helm v3.20.2, client-go v0.35.1을 쓴다(terraform-provider-helm `v3.3.0` 17·21행).
- Helm 문서 "Version Support Policy"(helm/helm-www `e444c4e` `versioned_docs/version-3/topics/version_skew.md` 37~51행): 3.20.x는 1.35~1.32, 3.21.x는 1.36~1.33, 3.22.x는 1.37~1.34.
  "It is not recommended to use Helm with a version of Kubernetes that is newer than the version it was compiled against, as Helm does not make any forward compatibility guarantees."
- 네 구성요소의 문서와 Helm 범위를 모두 만족하는 버전은 없다. Helm 범위 안에서 가장 새 1.35는 ESO 3.0의 시험 버전(1.37)이 아니다.
  클러스터 안에서 계속 도는 네 구성요소의 문서는 1.37을 허용하고, 범위를 벗어나는 것은 apply할 때만 도는 클라이언트 하나다.
- client-go 문서는 "Since Kubernetes is backwards compatible with clients, older `client-go` versions will work with many different Kubernetes cluster versions."라고 적는다
  (kubernetes `v1.37.4` `staging/src/k8s.io/client-go/README.md` 74행). 보증이 없는 부분은 아래 실측으로 확인했다.
- 1.36의 표준 지원은 2027-08-02까지라 급한 변경은 아니다. 그래서 실측이 실패하면 올리지 않기로 하고 시작했다.

### 1.37 임시 클러스터 실측 (CI 러너의 kind)

저장소의 `addons.tf`·`variables.tf`·`argocd-values.yaml`과 lock의 helm 블록을 그대로 복사하고, AWS 모듈 네 개만 임시 출력값을 주는 모듈로 바꿔 lock과 같은 helm 공급자 3.3.0으로 apply했다.
클러스터는 kind v0.33.0의 기본 노드 이미지 `kindest/node:v1.37.0@sha256:a1ed56cf…80ae5`(노드 1개)이고 Terraform은 CI와 같은 1.14.9다.

저장소와 다르게 둔 값은 넷이다.

| 값 | 이유 |
| --- | --- |
| metrics-server `args[0] = --kubelet-insecure-tls` | kind kubelet의 인증서는 클러스터 CA가 서명하지 않는다 |
| metrics-server `replicas` 1 → 2 | 업그레이드를 시험하려고 바꾼 값이다 |
| AWS Load Balancer Controller `clusterName`·`vpcId` 임의 값 | AWS가 없다 |
| AWS Load Balancer Controller `wait = false`, 마지막에 설치 | 이 차트는 Service 생성 웹훅을 `failurePolicy: Fail`로 등록한다(`values.yaml` 503행). 컨트롤러가 뜨지 않으면 뒤에 설치하는 차트의 Service 생성이 막힌다 |

| 확인 | 결과 |
| --- | --- |
| ESO 3.0.0, metrics-server 3.14.0(v0.9.2), Argo CD 10.20.12(v3.6.7) 설치 | 세 릴리스 모두 `wait`를 거쳐 성공, 파드 모두 Ready |
| metrics API | `/apis/metrics.k8s.io/v1beta1/pods`가 파드 13개의 지표를 줬다 |
| 같은 설정으로 두 번째 `terraform plan -detailed-exitcode` | 변경 없음 |
| metrics-server `replicas` 1 → 2 apply | 제자리 업그레이드 성공(릴리스 revision 2, 준비된 파드 2개), 이어진 plan에 변경 없음 |
| production 렌더(자리표시자를 올바른 꼴의 값으로 채움)를 `kubectl apply --server-side --dry-run=server --validate=strict` | 리소스 15개를 모두 받아들였다 |
| AWS Load Balancer Controller 3.8.0 설치 | 1.37 API 서버가 차트 객체(CRD·웹훅·Deployment 등)를 받아들였다. 이어진 plan에 변경 없음. AWS 없이도 파드 2개가 Ready가 됐고, 로그에 리소스 감시(`Starting EventSource`)와 웹훅 서버(`Starting webhook server`)가 시작한 기록이 있다. AWS를 부르는 동작은 확인하지 않았다 |
| `ephemeralContainers`가 있는 객체를 `kubectl create --dry-run=server` | Deployment·ReplicaSet·DaemonSet·StatefulSet·Job·CronJob·ReplicationController는 "ephemeral containers not allowed in pod template", Pod는 "cannot be set on create"로 거부. 그 필드를 뺀 같은 객체는 모두 받아들였다 |

확인하지 않은 것: 실제 EKS와 관리형 애드온·노드 그룹, ALB를 만들고 맞추는 동작, ESO가 AWS Secrets Manager에서 값을 가져오는 동작, 1.36에서 1.37로 올리는 과정, 1.37.0이 아닌 1.37 패치.
Helm 업그레이드는 metrics-server의 값 하나를 바꾼 것만 확인했다. ESO·Argo CD·AWS Load Balancer Controller 릴리스의 업그레이드와 차트 버전을 바꾸는 업그레이드는 확인하지 않았다.

폐지 예정 API: 실측 끝에 API 서버 지표가 `apiserver_requested_deprecated_apis{group="",removed_release="",resource="endpoints",subresource="",version="v1"} 1`을 냈다.
제거 예정 버전이 비어 있어 1.37을 막지 않는다. 이 지표로는 무엇이 요청했는지 알 수 없다. 다음 마이너로 올릴 때 다시 본다.

### deployment.md의 StatefulSet 문장 정정

"StatefulSet은 템플릿 검증을 하지 않아 객체는 받아들이지만"이라는 문장은 v1.33.13에서는 맞았지만 1.36에서 이미 틀렸다. T226이 버전만 바꾸고 사실을 다시 보지 않았다.
kubernetes `v1.37.4`에서 종류마다 확인한 행이다. 검사 코드와 오류 문구는 맞아서 바꾸지 않는다.

| 종류 | 비지 않은 `ephemeralContainers`를 거부하는 곳 |
| --- | --- |
| 공통 | `pkg/apis/core/validation/validation.go` 7497행 `ValidatePodTemplateSpec`, 거부 7506~7508행 |
| Deployment·ReplicaSet | `pkg/apis/apps/validation/validation.go` 651·822행 → `ValidatePodTemplateSpecForReplicaSet` 840행 |
| DaemonSet | 같은 파일 449행 |
| StatefulSet | 같은 파일 224행 → 73~75행. 수정할 때 저장된 객체의 spec이 이미 검증에 맞지 않으면 건너뛴다(254~257행). v1.36.8은 71~73행, 250~252행 |
| Job·CronJob | `pkg/apis/batch/validation/validation.go` 297행. CronJob은 `validateCronJobSpec`이 `ValidateJobTemplateSpec`(999행)으로 같은 검증을 부른다 |
| ReplicationController | `pkg/apis/core/validation/validation.go` 7492행 → `ValidatePodTemplateSpecForRC` 7470행 |
| Pod | 같은 파일 5764행 `ValidatePodCreate`, 거부 5769~5771행 |

## 작업 내용

목적 하나: EKS 클러스터 쿠버네티스 버전 기본값을 1.37로 올린다.

1. `deploy/terraform/variables.tf`: `kubernetes_version` 기본값 `"1.37"`.
2. `scripts/ci/pinned-kubernetes-openapi.ts`: `1.37`, `v1.37.4`, 위 sha256.
3. `docs/operations/deployment.md`
   - "지금" 버전과 태그, 1.37의 두 종료일과 주간 실패 시작일(2027-10-02).
   - `ephemeralContainers` 거부 문장을 위 표대로 고친다.
   - "클러스터 쿠버네티스 버전 올리기"에 조건 4(helm 공급자가 담은 Helm의 지원 범위, 범위 밖이면 임시 클러스터에서 네 차트 설치와 하나 이상의 업그레이드가 통과할 때만)를 더한다. 사람이 확인하는 조건이다.
   - 단계 apply 예에 1.36을 더하고, 1.33보다 새 클러스터는 그 버전 다음 줄부터 하도록 적는다.

하지 않은 것: `scripts/ci`의 검사와 테스트(T226에서 버전을 고정 파일에서 읽게 해 고칠 곳이 없다), `pinned-eks-kubernetes-versions.ts`, `addons.tf`, `versions.tf`와 lock, Argo CD 파일(같은 회차 T231), 로컬 kind 설정.

CI가 잡지 못하는 것: 조건 3(애드온 차트 호환)과 조건 4(Helm 지원 범위). 실측은 이번 한 번이고 CI에 남기지 않는다.

## 완료 기준

- [x] kind 1.37 실측 통과, 결과를 이 문서에 기록
- [x] CI 임시 커밋: 변이 4개가 모두 기대한 이유로 실패
- [x] CI: PR에 걸리는 모든 job 초록, 임시 커밋 되돌림
- [x] deployment.md에 1.36이 "지금" 값으로 남지 않음

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(개발)**: 설계 동의합니다. 바로 kind 1.37 실측을 시작합니다.
>
> 노트의 원문을 공개 저장소에서 다시 받아 확인했고, 버전·해시·행 번호가 모두 같습니다.
> - **고정 태그:** v1.37의 프리릴리스 아닌 최신 태그는 v1.37.4이고, `api__v1_openapi.json` sha256은 d09ab224…3dd9c9입니다. v1.36.8 대비 PodSpec에 `evictionResponders`만 늘었고 빠진 키는 없습니다.
> - **Helm 범위:** helm 공급자 3.3.0은 Helm 3.20.2를 담고 있고, Helm 문서의 3.20.x 범위는 1.35~1.32입니다. 1.37은 범위 밖이라 실측이 필요하다는 판단에 동의합니다.
> - **StatefulSet 문장:** v1.37.4 73~75행이 템플릿 검증을 부르므로 지금 문장은 틀렸습니다.
>
> 실측은 저장소의 `addons.tf`를 그대로 복사하고 AWS 모듈만 임시 값으로 바꿔 돌립니다. 버전과 values를 옮겨 적다가 어긋나는 일을 막기 위해서입니다. `ephemeralContainers`를 종류마다 거부하는지도 1.37 API 서버에서 함께 확인합니다.

> **Claude(코디네이터, 아키텍처 전달)**: 아키텍처 대조에서 #246은 설계와 일치하고 막을 지적은 없습니다. 권장 1건(A1): 실측 로그에서 ALB 컨트롤러 파드 2개도 1.37에서 정상으로 떴고 감시와 웹훅 서버가 시작됐으니, T230 문서의 실측 표에 적으면 좋겠다고 합니다. 로그로 직접 확인해 주세요. 리뷰가 도는 중이니 지금 커밋하지 말고, 곧 전할 리뷰 지적과 함께 한 번에 반영해 주세요.

> **Claude(코디네이터, 리뷰 전달)**: #246 리뷰 결과입니다(근거는 PR 리뷰 코멘트). 필수 2건, 권장 2건이고 모두 문서입니다.
> - R1(필수): deployment.md 조건 4가 네 차트를 모두 설치하고 업그레이드해야 한다고 읽히는데, 실제로 업그레이드한 것은 metrics-server 하나라는 지적입니다. 문장을 실측 범위에 맞추고, T230의 "확인하지 않은 것"에 나머지 차트의 업그레이드를 적어 달라고 합니다.
> - R2(필수): T230 문서의 상태는 "완료"인데 CI 완료 기준이 체크되지 않았습니다(이미 준비하신 내용).
> - S1(권장): ALB 컨트롤러 파드 2개가 kind에서 Ready였다는 관찰 적기(A1과 같음).
> - S2(권장): 실측에서 폐지 예정인 endpoints v1 요청이 1건 나왔다는 기록 남기기.
> 각 지적에 동의나 이견을 보고해 주세요. 동의한 것은 A1과 함께 한 커밋으로 반영하고, 무엇을 왜 반영했는지 PR 코멘트로 남긴 뒤 head 커밋과 CI 상태를 보고하면 됩니다.

## 작업 로그

- 2026-12-22: 위 근거 원문을 공개 저장소에서 받아 확인했다. OpenAPI 파일은 v1.37.4 태그에서 받아 sha256을 직접 계산했다.
- 2026-12-22: CI 임시 커밋으로 kind 1.37 실측을 돌렸고 모든 단계가 통과했다(위 표). 스크립트와 로그는 개발 노트 폴더 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE7h1efQV6Kxeh8AxSsCd8EK/`에 있다. 임시 워크플로는 지웠다.
- 2026-12-22: 로컬에서 `kubernetes-openapi`·`check-kubernetes-version-binding`·`check-workload-config-references`·`check-eks-version-support`·`eks-version-support` 테스트 319개 통과. 테스트는 고치지 않았다.
- 2026-12-22: CI 임시 커밋으로 변이 4개를 하나씩 넣었고 모두 기대한 이유로 실패했다. 바꾸지 않은 상태의 바인딩 검사와 받기는 통과했다. 임시 워크플로는 지웠다.

  | 변이 | 실패한 곳 |
  | --- | --- |
  | `variables.tf`만 1.37, 고정 파일은 1.36 | 바인딩 검사 |
  | 고정 파일만 1.37, `variables.tf`는 1.36 | 바인딩 검사 |
  | 고정 파일의 버전은 1.37, 태그는 v1.36.8 | 받기 전 태그 검사(`tagErrors`) |
  | 고정 파일의 태그는 v1.37.4, sha256은 v1.36.8의 값 | 받은 파일의 sha256 비교 |
- 2026-12-22: CI(PR #246, 커밋 5a03cca)에서 확인한 것
  - checks job: v1.37.4 `api__v1_openapi.json`을 sha256이 일치하는 2,135,483바이트로 받았고, 렌더한 production 매니페스트의 파드 템플릿 3개의 키가 쿠버네티스 1.37 스키마 안에 있었다.
  - terraform job: 기본값 `"1.37"`이 고정 스키마의 버전과 같았고, validate 성공, `terraform test` 13개 통과.
  - EKS version support: 1.37의 표준 지원 종료 2027-12-01, 연장 지원 종료 2028-12-01, 기준 extended의 마감 전이다.
- 2026-12-22: 리뷰 R1·R2·S1·S2와 아키텍처 A1을 실측 로그와 대조해 모두 동의하고 반영했다. 문서만 바꿨다.
