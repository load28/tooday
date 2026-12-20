# T220 — 렌더한 워크로드가 참조하는 ConfigMap·Secret이 렌더에 있는지 CI에서 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

T218은 설정·비밀 → 마이그레이션 Job → Deployment의 **순서**만 본다. 파드 템플릿이 가리키는 ConfigMap·Secret 이름이 렌더에 **있는지**는 아무도 보지 않는다.
`deploy/k8s/base/bff.yaml` 54~58행·`bff-migrate-job.yaml` 36~40행은 `bff-config`·`bff-secrets`, `web.yaml` 47~49행은 `web-config`를 `envFrom`으로 읽는다.
`bff-config`·`web-config`는 production `kustomization.yaml`의 `configMapGenerator`가 해시를 붙여 만들고, `bff-secrets`는 production `external-secret.yaml`의 ExternalSecret이 만든다.
이름이 하나라도 어긋나면 kustomize build는 성공하고(아래 실측) 파드만 뜨지 않는다. optional이면 설정·비밀이 말없이 빠진다.

### 근거 (원문을 직접 열어 행 번호를 확인)

| 사실 | 출처 |
| --- | --- |
| 없는 ConfigMap을 optional 없이 참조하면 "the Pod won't start". 파드는 같은 namespace의 ConfigMap만 참조한다 | kubernetes/website 026c5f4 `content/en/docs/tasks/configure-pod-container/configure-pod-configmap.md` 872~877행, 895~896행 |
| "By default, Secrets are required. None of a Pod's containers will start until all non-optional Secrets are available." optional이면 "If an optional Secret doesn't exist, Kubernetes ignores it." imagePullSecrets도 같은 namespace의 Secret 참조 | 같은 저장소 `content/en/docs/concepts/configuration/secret.md` 509~510행, 514~515행, 583행 |
| kustomize는 아는 경로(fieldSpecs)에서만 생성기 이름을 해시 이름으로 바꾼다. ConfigMap 목록에 `ephemeralContainers`와 ReplicationController는 없다 | kustomize v5.7.0 `api/internal/konfig/builtinpluginconsts/namereference.go` 30~143행(ConfigMap), 144행~(Secret) |
| ExternalSecret이 만드는 대상 이름은 `spec.target.name`, 없으면 "Defaults to the .metadata.name of the ExternalSecret resource". `spec.target.manifest`가 있으면 Secret 대신 그 apiVersion·kind를 만든다 | external-secrets main 3384e87 `apis/externalsecrets/v1/externalsecret_types.go` 240~241행, 222~235행, 264~269행 |
| `creationPolicy`는 Owner·Orphan·Merge·None·CreateOrMerge(기본 Owner). "CreatePolicyMerge does not create the Secret", "CreatePolicyNone does not create a Secret", CreateOrMerge는 없으면 만든다 | 같은 파일 39~61행, 248~252행 |

## 작업 내용

### 1. 공유 워크로드 표: `scripts/ci/workloads.ts`(새)

워크로드 8종과 파드 spec 경로를 한 곳에 둔다.
apps/v1 Deployment·ReplicaSet·StatefulSet·DaemonSet, batch/v1 Job, v1 ReplicationController는 `spec.template.spec`,
batch/v1 CronJob은 `spec.jobTemplate.spec.template.spec`, v1 Pod는 `spec`.
T218(`check-argocd-sync-order.ts`)의 워크로드 종류 이름 목록은 이 표에서 꺼낸다. T218 테스트는 고치지 않고 통과한다.

### 2. 검사: `scripts/ci/check-workload-config-references.ts <렌더 파일>`

YAML 읽기·종류 판정은 `rendered-manifest.ts`, 모르는 키·`widen`은 `argocd-application.ts`를 쓴다.

- **대상 선정(기본 포함)**: 렌더의 모든 리소스를 apiVersion·kind 정확 일치로 워크로드 표 8종과 파드를 만들지 않는 종류 표
  (v1 Namespace·Service·ConfigMap·Secret, external-secrets.io/v1 ExternalSecret, autoscaling/v2 HorizontalPodAutoscaler, policy/v1 PodDisruptionBudget,
  networking.k8s.io/v1 NetworkPolicy·Ingress)로 나눈다. 어느 표에도 없으면 오류다(다른 apiVersion의 Deployment·CronJob 포함). 파드 템플릿이 0개여도 오류다.
- **대상 집합**: ConfigMap = v1 ConfigMap의 (namespace, name). Secret = v1 Secret + ExternalSecret 산출물.
  ExternalSecret 산출물은 (ExternalSecret의 namespace, `spec.target.name` 없으면 `metadata.name`)이고, 종류는 `spec.target.manifest`의 apiVersion·kind, 없으면 v1 Secret이다.
  산출물이 v1 ConfigMap이면 ConfigMap 집합에 들고, v1 ConfigMap·Secret이 아니면 어느 집합에도 들지 않는다.
  `creationPolicy`가 없거나 Owner·Orphan·CreateOrMerge면 산출물로 세고, Merge·None이면 세지 않는다(같은 이름 대상이 렌더에 따로 있어야 한다). 그 밖의 값은 오류다.
  `spec`·`target`·`target.name`·`manifest` 모양이 틀려도 오류다(`spec`·`target`은 없으면 빈 객체, 있으면 객체여야 한다).
- **참조 수집(허용 목록, 모르는 키는 거부)**: 파드 spec의 `containers`·`initContainers`·`ephemeralContainers` 각각의
  `envFrom[]`(configMapRef, secretRef, prefix), `env[].valueFrom`(configMapKeyRef, secretKeyRef, fieldRef, resourceFieldRef),
  파드의 `volumes[]` 원천(configMap `.name`, secret `.secretName`, projected `sources[]`의 configMap·secret `.name`·downwardAPI·serviceAccountToken, emptyDir, downwardAPI),
  `imagePullSecrets[].name`. 허용 목록 밖의 키(fileKeyRef, persistentVolumeClaim, csi, clusterTrustBundle 등)는 오류다.
  배열이어야 할 곳이 배열이 아니거나, 항목이 객체가 아니거나, 이름이 비어 있지 않은 문자열이 아니면 오류다. `optional` 값은 보지 않는다.
- **판정**: 참조마다 (워크로드 namespace, 이름)이 같은 종류 집합에 정확히 있어야 한다(대소문자·공백 그대로). Secret 참조를 같은 이름 ConfigMap이 풀지 못한다.
- 오류는 모두 모아 `::error file=<파일>::<Kind> <namespace>/<name>: <경로>가 가리키는 …`로 낸다. 통과 줄은 리소스 수, 파드 템플릿 수와 이름, 참조 수, 풀린 대상을 적는다.

### 3. CI·문서

- `.github/workflows/test.yml` checks job의 "Argo CD sync order (rendered production overlay)" 바로 뒤에 테스트 단계와 검사 단계를 둔다(키는 name·run만).
- `docs/operations/deployment.md` 동기화 순서 절 끝에 확인하는 것과 확인하지 않는 것을 적는다.

## 완료 기준

- [x] 지금 production 렌더가 통과한다(CI 실측, 실제 해시 이름)
- [x] base `bff.yaml` secretRef 이름을 바꾸면 kustomize build는 성공하고 새 검사만 실패한다(CI 임시 커밋)
- [x] ExternalSecret `target.name`을 바꾸면 새 검사가 실패한다(CI 임시 커밋)
- [x] base 이름으로 쓴 initContainers 참조는 kustomize가 해시 이름으로 바꿔 통과하고, ephemeralContainers 참조는 바꾸지 않아 실패한다(CI 임시 커밋)
- [x] 새 테스트·T218 테스트 통과, 절반만 고친 변이에서 테스트가 실패한다

## 대화 기록

> **사용자**: 한 회차 하자

## 작업 로그

- 2026-12-20: 아키텍처 설계(71회차 PR 1)를 main 코드·kubernetes/website·kustomize v5.7.0·external-secrets 원문과 대조했다.
  `creationPolicy` Merge·None은 Secret을 만들지 않는데 설계가 이를 보지 않아 거짓 통과가 나는 점을 보고했고, 아키텍처가 받아들여 규칙을 더했다. 나머지는 동의했다.
- 2026-12-20: 구현. 새 테스트 132 pass(처음 보고에 136으로 잘못 적었다), T218 테스트 무수정 61 pass. 저장소 안에서 검사 변이 10개가 모두 테스트에서 실패했다.

  | 변이 | 실패 수 |
  | --- | --- |
  | `initContainers`를 읽지 않음 | 8 |
  | `ephemeralContainers`를 읽지 않음 | 8 |
  | secret 볼륨을 `.name`으로 읽음 | 4 |
  | `creationPolicy` Merge·None도 산출물로 셈 | 7 |
  | `target.name`을 보지 않고 `metadata.name`만 | 4 |
  | projected 볼륨을 읽지 않음 | 6 |
  | 파드 spec 경로를 `spec.template.spec`로 고정 | 2 |
  | namespace를 보지 않음 | 2 |
  | `target.manifest`를 보지 않음 | 6 |
  | 볼륨 원천 허용 목록 삭제 | 3 |
- 2026-12-20: CI 실측(PR #234). 작업 환경에는 kustomize·biome가 없어 모두 CI에서 했다. 임시 커밋은 각각 바로 되돌렸고 main과 비교한 `deploy/` diff는 없다.
  - (a) 첫 커밋의 실제 production 렌더 통과: `리소스 15개 중 파드 템플릿 3개(Deployment tooday/bff, Deployment tooday/web, Job tooday/bff-migrate)의 설정·비밀 참조 5개가 모두 렌더 안의 대상으로 풀린다 — ConfigMap tooday/bff-config-b9hbmt7f5b, Secret tooday/bff-secrets, ConfigMap tooday/web-config-h7h22m2gdm`.
    https://github.com/load28/tooday/actions/runs/50575380137/job/156056483675
  - (d) 임시 커밋 9b2f907: base `web.yaml`에 `initContainers`·`ephemeralContainers`를 더하고 둘 다 base 이름 `web-config`를 `configMapRef`로 읽게 했다.
    렌더에서 `initContainers`는 `web-config-h7h22m2gdm`으로 바뀌었고 `ephemeralContainers`는 `web-config` 그대로였다. 새 검사는 ephemeralContainers 한 줄만 오류였다.
    https://github.com/load28/tooday/actions/runs/50575682103/job/156057421401
  - (b) 임시 커밋 f3a92f9: base `bff.yaml`·`bff-migrate-job.yaml`의 `secretRef`를 `bff-secret`으로 바꿨다. kustomize build는 성공했고 새 검사 단계만 실패했다(Deployment bff, Job bff-migrate 두 줄).
    https://github.com/load28/tooday/actions/runs/50575784727/job/156057823043
  - (c) 임시 커밋 159bff6: production ExternalSecret `target.name`을 `bff-secrets-v2`로 바꿨다. 새 검사 단계만 실패했다(같은 두 줄, `bff-secrets`가 없음).
    https://github.com/load28/tooday/actions/runs/50576690107/job/156060565363
  - Biome 포맷은 (d) 커밋의 임시 단계(`bun install` 뒤 `biome format --write` + `git diff`)가 낸 diff를 그대로 적용했다.
- 2026-12-20: 리뷰·아키텍처 대조(PR #234 코멘트) 세 건을 반영했다.
  (1) `spec`이 객체가 아닌 ExternalSecret을 빈 spec으로 읽어 `metadata.name` Secret을 산출물로 셌다(`spec: "broken"` + secretRef가 통과). `spec`도 `spec.target`과 같은 규칙(없으면 빈 객체, 있으면 객체)으로 읽고, 아니면 오류를 내고 산출물로 세지 않는다. 테스트: spec 문자열·배열·null.
  (2) `creationPolicy` 오류 행에 `""`·`" Owner"`를 더했다(ESO CRD 열거값에 없다, `externalsecret_types.go` 40행).
  (3) 테스트 수를 실제 수로 고쳤다. 반영 뒤 새 테스트 137 pass, T218 61 pass.
  변이: 비객체 spec을 빈 spec으로 읽기 3 fail, `""`를 `undefined`로 보고 Owner로 세기 1 fail(`""` 행), creationPolicy를 trim 뒤 비교 1 fail(`" Owner"` 행).
