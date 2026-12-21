# T226 — EKS 클러스터 쿠버네티스 버전을 지원 중이고 Argo CD 3.5가 시험한 1.36으로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-21
- 완료: 2026-12-21

## 배경

`deploy/terraform/variables.tf` 19행 `kubernetes_version` 기본값은 `"1.33"`이었다. 1.33은 EKS 표준 지원이 2026-07-29에 끝나 오늘(2026-12-21)
연장 지원(클러스터 시간당 추가 요금) 기간이고, T225의 주간 `EKS version support` 검사가 의도대로 실패하고 있다.
74회차 아키텍처 설계가 이 태스크로 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRESFPbjVijx9Rjg21h48PBy8/working-notes.md`).

### 1.36을 고른 근거 (2026-12-21에 원문을 직접 받아 확인)

| 조건 | 원문 | 내용 |
| --- | --- | --- |
| EKS 지원 기간 | awsdocs/amazon-eks-user-guide 커밋 `24be928` `latest/ug/versioning/kubernetes-versions.adoc` 97~101행(T225 고정 원본) | `` `1.36` `` / April 22, 2026 / June 2, 2026 / August 2, 2027 / August 2, 2028. 1.37(91~95행, 표준 종료 December 1, 2027)도 있다 |
| Argo CD 3.5 시험 버전 | argo-cd `v3.5.13` `docs/operator-manual/tested-kubernetes-versions.md` | "3.5 \| v1.36, v1.35, v1.34, v1.33". 1.37은 3.6부터라(아키텍처 확인: v3.6.7 같은 파일 "3.6 \| v1.37, v1.36, v1.35, v1.34") 지금 Argo CD로는 1.36이 가장 새 버전이다 |
| External Secrets Operator 3.0.0 | 차트 `helm-chart-3.0.0` `deploy/charts/external-secrets/Chart.yaml` 7행, `main` `docs/introduction/stability-support.md` 21행 | `kubeVersion: ">= 1.30.0-0"`. 표의 3.0 행 시험 버전은 1.37(T222가 1.33에 쓴 것과 같은 근거) |
| AWS Load Balancer Controller 3.8.0 | `v3.8.0` `docs/deploy/installation.md` 22행 | "AWS Load Balancer Controller v2.5.0+ requires Kubernetes 1.22+" 뒤로 상한이 없다 |
| metrics-server 3.13.1(0.8.1) | metrics-server `master` `README.md` "Compatibility Matrix" 76행 | "0.8.x \| `metrics.k8s.io/v1beta1` \| 1.31+" |
| EKS 관리형 애드온·노드 | terraform-aws-eks `v21.30.2` `variables.tf` 694행, `main.tf` 819~827·838·891행, `node_groups.tf` 288행, `modules/eks-managed-node-group/variables.tf` | 애드온 `most_recent` 기본 true, `data "aws_eks_addon_version"`이 `kubernetes_version`으로 버전을 고른다. 노드 그룹은 클러스터 버전, `ami_type` 기본 `AL2023_x86_64_STANDARD`, `use_latest_ami_release_version` 기본 true. 따로 고칠 값이 없다 |
| 한 마이너씩 | 같은 awsdocs 커밋 `latest/ug/clusters/update-cluster.adoc` 98행 | "you can update only one minor version at a time". 1.33 → 1.36은 apply 한 번으로 못 한다 |
| 파드 템플릿 키 스키마 | kubernetes `v1.36.8`(`git ls-remote`로 본 프리릴리스 아닌 v1.36 최신 태그) `api/openapi-spec/v3/api__v1_openapi.json` | 2,128,765바이트, sha256 `a3cbb14c08e7832e80776e717a5658a178dccb3562cc5c1238193634b6985ff8`. v1.33.13과 비교해 `io.k8s.api.core.v1.PodSpec`에 `hostnameOverride`·`schedulingGroup`, `Container`에 `restartPolicyRules`가 늘었고 빠진 키는 없다 |
| ephemeralContainers 거부 | kubernetes `v1.36.8` `pkg/apis/core/validation/validation.go` 7187행(`ValidatePodTemplateSpec`, 7177행) | "ephemeral containers not allowed in pod template". deployment.md 문장은 버전만 바꾼다 |

### 사이 마이너(1.34·1.35·1.36)와 매니페스트 대조

| 원문 | 변경 | 우리 저장소 |
| --- | --- | --- |
| kubernetes/website `main` `content/en/docs/reference/using-api/deprecation-guide.md` "Removed APIs by release" | 가장 새 절이 v1.32. 1.34~1.36에서 제거된 API가 없다 | 쓰는 apiVersion은 `apps/v1`·`autoscaling/v2`·`batch/v1`·`networking.k8s.io/v1`·`policy/v1`·`v1`과 CRD(`argoproj.io/v1alpha1`·`external-secrets.io/v1`) |
| awsdocs `24be928` `latest/ug/versioning/kubernetes-versions-standard.adoc` 1.36 | `gitRepo` 볼륨 비활성, SELinux 볼륨 라벨 GA, `StrictIPCIDRValidation` 기본 켜짐(앞자리 0·비정규 CIDR 거부), Service `externalIPs` 폐지 예고 | `gitRepo`·`seLinuxOptions`·`externalIPs` 없음. NetworkPolicy `ipBlock.cidr`은 `0.0.0.0/0`(local)과 `<VPC_CIDR>`(= `vpc_cidr` 기본 `10.0.0.0/16`)로 정규형 |
| 같은 파일 1.35 | cgroup v1 지원 제거(AL2023은 v2 기본), containerd 1.x 마지막 버전, Ingress NGINX 은퇴, kube-proxy IPVS 폐지 예고 | 노드는 AL2023 기본 AMI, Ingress는 `ingressClassName: alb`(AWS Load Balancer Controller), kube-proxy는 관리형 애드온 기본 설정 |
| 같은 파일 1.34 | EKS 최적화 AL2 AMI 없음, AppArmor 폐지 예고, containerd 2.1 | AL2023이고 AppArmor 설정 없음 |

## 작업 내용

목적 하나: EKS 클러스터 쿠버네티스 버전을 지원 중인 1.36으로 올린다.

1. `deploy/terraform/variables.tf`: `kubernetes_version` 기본값 `"1.36"`. description에 이미 만든 클러스터는 한 마이너씩 올린다는 것과 deployment.md를 적는다.
2. `scripts/ci/pinned-kubernetes-openapi.ts`: `1.36`, `v1.36.8`, 위 sha256.
3. "지금 main 모양"을 검사하는 테스트의 버전 문자열을 리터럴 대신 `pinned-kubernetes-openapi.ts`에서 가져온다. 버전을 올릴 때 바뀌는 곳이
   원천 두 곳(`variables.tf` 기본값, 고정 파일)뿐이게 하기 위해서다. 버전 자리만 상수로 채우고 나머지 문구와 원문 경로는 리터럴로 둬서,
   스크립트가 다른 값을 찍으면 테스트가 실패한다.
   - `check-kubernetes-version-binding.test.ts`: main 모양 행, 거부 행(패치·공백·`v` 접두·숫자·다음 마이너)의 입력과 기대 문구. 다른 버전 행은
     고정 버전의 다음 마이너(`1.36` → `1.37`)를 쓴다 — 고정 값이 무엇이든 그와 다른 값이다.
   - `check-workload-config-references.test.ts`: 통과 문구, 모르는 키 문구, ephemeralContainers 문구.
   - 리터럴 그대로 둔 것: `kubernetes-openapi.test.ts`의 `tagErrors` 행, `eks-version-support.test.ts`의 1.33 달력 행, `pinned-download.test.ts`의 본문 예.
     이 테스트들의 대상은 지금 버전이 아니라 함수 동작이다. `check-kubernetes-version-binding.test.ts`의 "변수 항목이 문자열" 행 `'1.33'`도 형태 입력 예라 그대로다.
   - `check-workload-config-references.test.ts`는 손으로 만든 스키마 픽스처를 쓴다. 픽스처에 없는 키를 시험하던 `hostnameOverride`(PodSpec)·`restartPolicyRules`(Container) 행은
     두 키가 v1.36.8 원문에 있어 행 이름이 "1.36에서도 거부되는 키"로 읽힌다. 실제 쿠버네티스 키가 아닌 지어낸 키 `notInPodSpecSchema`·`notInContainerSchema`로 바꾸고
     행 이름은 "properties에 없는 지어낸 키"로 했다(아키텍처 대조 의견).
4. `docs/operations/deployment.md`: T222·T223·T225 절의 "지금" 값과 v1.36.8, T225 절의 판정 불가 조건은 버전을 적지 않는 일반 문장으로
   (코디네이터가 전달한 아키텍처 의견), 지금 1.36의 두 종료일과 주간 실패 시작일(2027-06-03). 새 절 "클러스터 쿠버네티스 버전 올리기 (T226)":
   고르는 조건, 함께 바꿀 파일, 새 클러스터와 이미 만든 클러스터(한 마이너씩, 단계 전후 확인), CI가 확인하지 않는 것.

하지 않은 것: 차트 버전(metrics-server 0.9는 다음 후보), Argo CD 버전(3.6은 다음 후보), 로컬 kind, `eks-version-support.ts`·`pinned-download.ts`(T227).

## 완료 기준

- [x] 로컬: 바꾼 테스트와 `kubernetes-openapi.test.ts`·`check-eks-version-support.test.ts` 통과
- [x] 로컬 변이(스크립트가 다른 버전·태그를 찍음, 다른 버전을 받아들임)가 모두 테스트를 실패시킨다
- [x] CI: PR에 걸리는 모든 job 초록(Kubernetes OpenAPI 고정·파드 템플릿 키 검사, terraform 바인딩·validate·test, EKS version support)

## 대화 기록

> **사용자**: 다음 두회차 진행

> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> 원문을 다시 확인한 결과입니다.
> - **고정 태그:** 프리릴리스를 뺀 v1.36 최신 태그는 지금도 v1.36.8입니다. `api__v1_openapi.json` sha256은 a3cbb14c…985ff8(2,128,765바이트)로 노트와 같습니다.
> - **ephemeralContainers 거부:** v1.36.8 `validation.go` 7187행 `ValidatePodTemplateSpec`에 같은 문장이 있습니다.
> - **스키마 차이:** 1.33.13 → 1.36.8에서 PodSpec·Container `properties`는 키가 추가만 됐고(`hostnameOverride`, `schedulingGroup`, `restartPolicyRules`) 빠진 키는 없습니다.
> - **기타 근거:** Argo CD 3.5 Tested versions "v1.36, v1.35, v1.34, v1.33", EKS 달력 1.36(표준 2027-08-02·연장 2028-08-02), update-cluster.adoc 98행도 노트와 같습니다.
>
> T225 절에서는 노트가 짚은 168행 외에 158행 "(지금 `1.33`…)"과 166행 "버전 칸이 정확히 `` `1.33` ``인 행"도 같이 고칩니다.

> **Claude(코디네이터)**: 아키텍처 의견(deployment.md T225 절 158·166행): 158행은 "(지금 `1.36`)" 한 곳에만 버전을 적는다. 166행의 판정하지 않는 경우에서 버전 칸 조건은 `1.33` 대신 "고정한 버전(`kubernetes_version`과 같은 값)"처럼 일반 문장으로 쓴다 — 테스트 문자열을 고정 파일 값에서 가져오게 한 것과 같은 이유로, 다음에 올릴 때 고칠 곳을 줄이기 위해서다.

> **Claude(코디네이터)**: 아키텍처 대조: 설계와 일치, 고칠 점 하나. check-workload-config-references.test.ts 503행 hostnameOverride·533행 restartPolicyRules 행은 v1.36.8 원문 PodSpec·Container에 둘 다 있는 키라, 행 이름이 "1.36에서도 거부되는 키"로 읽혀 틀린 정보가 된다. 실제 쿠버네티스 키가 아닌 지어낸 키(예: notInPodSpecSchema, notInContainerSchema)로 바꾸고 행 이름은 "properties에 없는 지어낸 키"로, 버전은 넣지 않는다. 반영하면 PR 코멘트로 남기고 CI 초록 후 보고해라. 리뷰는 별도 세션이 진행 중이다.

## 작업 로그

- 2026-12-21: 위 근거 원문을 raw.githubusercontent.com에서 받아 확인했다. OpenAPI 파일은 v1.36.8 태그에서 받아 sha256을 직접 계산했고,
  v1.33.13 파일과 PodSpec·Container `properties` 키를 비교했다.
- 2026-12-21: 로컬 `bun test ./scripts/ci/check-workload-config-references.test.ts ./scripts/ci/check-kubernetes-version-binding.test.ts ./scripts/ci/check-eks-version-support.test.ts ./scripts/ci/kubernetes-openapi.test.ts` 255개 통과.
  변이 6개를 하나씩 넣어 테스트를 돌렸고 모두 실패했다.

  | 변이 | 실패 테스트 수 |
  | --- | --- |
  | 통과 문구의 버전을 `1.33` 리터럴로 | 1 |
  | 모르는 키 문구에 버전 대신 태그 | 26 |
  | ephemeralContainers 문구의 버전을 `1.33` 리터럴로 | 4 |
  | 바인딩이 `1.36`·`1.37`을 모두 받아들임 | 1 |
  | 바인딩 오류 문구의 버전을 `1.33` 리터럴로 | 9 |
  | 바인딩 문구의 원문 출처를 v1.33.13 리터럴로 | 10 |
- 2026-12-21: CI(PR #241, 첫 커밋)에서 PR에 걸리는 job 6개가 모두 초록이었다.
  - checks job: v1.36.8 `api__v1_openapi.json`을 `sha256 a3cbb14c…985ff8이 일치하는 2128765바이트`로 받았고, 렌더한 production 매니페스트의
    파드 템플릿 3개(Deployment tooday/bff, Deployment tooday/web, Job tooday/bff-migrate)의 키가 쿠버네티스 1.36 스키마 안에 있었다.
  - terraform job: `variable "kubernetes_version"의 기본값 "1.36"이 파드 템플릿 키 스키마의 쿠버네티스 버전과 같다(kubernetes v1.36.8 …)`, validate 성공, `terraform test` 11개 통과.
  - EKS version support: `쿠버네티스 1.36: 표준 지원 종료 2027-08-02, 연장 지원 종료 2028-08-02. 기준 extended의 마감은 … 2028-08-02이고 오늘은 2026-12-21다 — 마감 전이다`.
    같은 원문으로 주간 기준(standard)의 마감은 2027-06-03이라 주간 실행도 통과한다.
- 2026-12-21: 아키텍처 대조 반영. 픽스처 밖 키 행의 `hostnameOverride`·`restartPolicyRules`를 지어낸 키 `notInPodSpecSchema`·`notInContainerSchema`로 바꿨다.
  로컬 `check-workload-config-references.test.ts` 통과.
