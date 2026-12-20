# T223 — 렌더한 파드 템플릿의 키가 클러스터 쿠버네티스 버전(1.33)의 스키마 안에 있는지 CI에서 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

T220(`scripts/ci/check-workload-config-references.ts`)은 렌더한 production 매니페스트에서 파드 템플릿의 ConfigMap·Secret 참조를 확인하지만,
파드 spec·컨테이너에 쿠버네티스 API에 없는 키가 있어도 통과시킨다. 쿠버네티스 API 서버는 모르는 필드를 필드 검증 모드에 따라 버리거나
거부하므로, 오타나 새 버전에만 있는 필드가 렌더에 들어가면 설정이 말없이 빠지거나 동기화가 실패한다. 71회차 마무리의 다음 후보
"PodSpec·Container 키 허용 목록(1.33 태그)"을 72회차 아키텍처 설계가 이 태스크로 정했다.

클러스터 버전은 `deploy/terraform/variables.tf` 19~23행 `kubernetes_version` 기본값 `"1.33"`이다.

근거 원문(2026-12-20에 직접 열어 확인):

| 위치 | 내용 |
| --- | --- |
| proxy.golang.org `k8s.io/api/@v/list` | v0.33 최신 패치는 v0.33.13(2026-06-12 태그) |
| k8s.io/api v0.33.13 `core/v1/types.go` 2754행 `type Container struct` | json 필드 24개. v0.33.0과 파일이 바이트 단위로 같다 |
| 같은 파일 3883행 `type PodSpec struct` | json 필드 40개 |
| kubernetes v1.33.13 `api/openapi-spec/v3/api__v1_openapi.json`(1,972,821바이트, sha256 `752ac799…5c03`) | `components.schemas["io.k8s.api.core.v1.PodSpec"].properties` 40개, `["io.k8s.api.core.v1.Container"].properties` 24개. 위 types.go json 필드와 집합이 같다(키는 알파벳 순) |
| 같은 파일 4758행 `EphemeralContainerCommon` | Container와 같은 24개, `targetContainerName`은 `EphemeralContainer`에만 있다 |
| k8s.io/api master `core/v1/types.go` | PodSpec에 `hostnameOverride`·`schedulingGroup`·`evictionResponders`·`podNetwork`, Container에 `restartPolicyRules`·`hostCgroupNamespace`가 더 있다(1.33에는 없다). `workloadRef`는 master에서도 주석 처리된 필드다(4885행) |
| kubernetes v1.33.13 `pkg/apis/core/validation/validation.go` 6399·6409행 | `ValidatePodTemplateSpec`: 비지 않은 `spec.ephemeralContainers`는 Forbidden "ephemeral containers not allowed in pod template" |
| 같은 파일 5179·5185행 | `ValidatePodCreate`: `ephemeralContainers`는 Forbidden "cannot be set on create". `pkg/registry/core/pod/strategy.go` 116행이 파드 생성에서 부른다 |
| 같은 파일 6359~6371·6394행 | ReplicationController: `ValidatePodTemplateSpecForRC` → `ValidatePodTemplateSpec` |
| v1.33.13 `pkg/apis/apps/validation/validation.go` 393·770~782행 | DaemonSet, Deployment·ReplicaSet(`ValidatePodTemplateSpecForReplicaSet`)이 `ValidatePodTemplateSpec`을 부른다 |
| 같은 파일 53~74행 | StatefulSet의 `ValidatePodTemplateSpecForStatefulSet`은 `ValidatePodTemplateSpec` 호출이 주석 처리돼 있다(66~69행) |
| v1.33.13 `pkg/controller/controller_utils.go` 582행, `pkg/controller/statefulset/stateful_set_utils.go` 522행 | StatefulSet 컨트롤러는 템플릿 spec을 그대로 복사해 파드를 만든다 → 위 `ValidatePodCreate`가 거부한다 |
| v1.33.13 `pkg/apis/batch/validation/validation.go` 276·762·846행 | Job은 `ValidatePodTemplateSpec`을, CronJob은 `ValidateJobTemplateSpec` → `validateJobSpec`으로 같은 함수를 부른다 |

그래서 T220 검사의 워크로드 8종 어디에서도 비지 않은 `ephemeralContainers`는 실행될 수 없다. T220이 그 항목의 참조까지 읽던 분기는
도달할 수 없는 경우를 다루고 있었다.

## 작업 내용

목적 하나: 렌더한 파드 템플릿의 키가 클러스터 쿠버네티스 버전의 PodSpec·Container 스키마 안에 있다.

1. `scripts/ci/pinned-kubernetes-openapi.ts`(새): 출처 데이터만 둔다.
   `{ kubernetesVersion: '1.33', tag: 'v1.33.13', path: 'api/openapi-spec/v3/api__v1_openapi.json', sha256 }`.
   허용 목록을 손으로 옮겨 적지 않는다(리뷰 R1: 길이를 지키는 옮겨 적기 오타는 어떤 테스트도 독립 출처 없이 잡지 못한다).
2. `scripts/ci/kubernetes-openapi.ts`(새, 순수 함수): `tagErrors`(태그가 정확히 `v${kubernetesVersion}.<패치 번호>`), `openApiUrl`,
   `digestError`(sha256 정확 비교), `readPodSchema`(PodSpec·Container `properties` 키, 스키마나 `properties`가 없거나 객체가 아니거나 비면 오류).
3. `scripts/ci/fetch-kubernetes-openapi.ts <출력 경로>`(새): 데이터로 URL을 만들어 받고, HTTP 실패·sha256 불일치는 오류, 일치할 때만 저장한다.
   태그와 sha256으로 이중 고정한다. checks job에서 렌더 뒤, 키 검사 앞에 둔다.
4. `check-workload-config-references.ts <렌더> <OpenAPI>`:
   - 파드 spec 키 ⊆ PodSpec `properties`, `containers`·`initContainers` 항목 키 ⊆ Container `properties`. 집합으로 비교하고 대소문자·공백까지
     정확히 같아야 한다. 오류는 위치마다 모은다.
   - `ephemeralContainers`는 없거나 빈 배열이어야 한다. 비지 않으면 오류, 배열이 아니면 형태 오류.
   - 그래서 참조를 읽는 컨테이너 목록에서 `ephemeralContainers`를 뺀다(도달할 수 없는 분기 제거).
   - 통과 줄에 "키가 쿠버네티스 1.33 스키마(출처) 안에 있고"를 더한다.
5. `scripts/ci/check-kubernetes-version-binding.ts`(새) + 테스트: terraform-config-inspect JSON의 `variables.kubernetes_version.default`가
   `pinned-kubernetes-openapi.ts`의 `kubernetesVersion`과 정확히 같은 문자열이어야 한다. 표와 클러스터 버전이 따로 움직이지 않게 묶는다.
   T213·T217의 `readConfigInspect`를 함께 쓴다.
6. `test.yml` terraform job: "Module call file" 단계 뒤에 테스트 단계와 검사 단계.
7. `docs/operations/deployment.md` T220 문단 뒤에 범위 문단. T220 문단의 `ephemeralContainers` 언급과 kustomize 해시 이름 문장은 도달할 수
   없게 됐으므로 뺀다.

### 한계

- 키 이름만 본다. 값의 타입·허용 값, 중첩 객체(`securityContext`·`resources` 등) 안의 키는 보지 않는다.
- 기능 게이트로 켜고 끄는 필드는 1.33 스키마에 있으면 통과한다(게이트 상태는 보지 않는다).
- 바인딩 검사는 변수의 기본값만 본다. tfvars로 덮어쓴 버전은 보지 않는다.

## 완료 기준

- [x] 로컬: `bun test ./scripts/ci/` 전체 통과
- [x] 로컬 변이가 모두 이 태스크의 테스트를 실패시킨다(작업 로그)
- [x] CI 임시 커밋 실측 (a)~(d)
- [x] CI: 되돌린 뒤 모든 job 초록

## 대화 기록

> **사용자**: 한회차 더해봐

## 작업 로그

- 2026-12-20: 위 원문을 raw.githubusercontent.com·proxy.golang.org에서 직접 받아 행 번호와 필드 수를 확인했다. types.go의 struct 본문에서
  json 태그를 뽑아 `pod-spec-fields.ts` 표와 순서까지 같음을 확인했다.
- 2026-12-20: 로컬 `bun test ./scripts/ci/` 845 pass. 변이 17개를 하나씩 넣어 테스트가 모두 실패함을 확인했다.

  | 변이 | 실패 테스트 수 |
  | --- | --- |
  | initContainers 키 검사 빠짐 | 9 |
  | PodSpec 키 검사 빠짐 | 8 |
  | ephemeralContainers 검사 빠짐 | 7 |
  | 비지 않은 ephemeralContainers 허용 | 4 |
  | 빈 배열 ephemeralContainers 거부 | 2 |
  | ephemeralContainers가 배열 아니어도 통과 | 3 |
  | ephemeralContainers 참조를 다시 읽음 | 4 |
  | 키 대소문자 무시 | 6 |
  | 키 앞뒤 공백 trim | 6 |
  | PodSpec 표에 master 키 추가 | 2 |
  | PodSpec 표에서 키 하나 빠짐 | 1 |
  | Container 표에 PodSpec 키 섞임 | 3 |
  | 바인딩: `!=` 느슨한 비교 | 1 |
  | 바인딩: trim 비교 | 3 |
  | 바인딩: 접두 일치 | 3 |
  | 바인딩: 기본값 없으면 통과 | 2 |
  | 바인딩: major.minor만 비교 | 3 |
- 2026-12-20: CI 실측(PR #236).
  - (a) 첫 커밋 002a544의 실제 production 렌더: `리소스 15개 중 파드 템플릿 3개(Deployment tooday/bff, Deployment tooday/web, Job tooday/bff-migrate)의
    키가 쿠버네티스 1.33 스키마(k8s.io/api v0.33.13 core/v1/types.go) 안에 있고 설정·비밀 참조 5개가 모두 렌더 안의 대상으로 풀린다`.
    같은 실행에서 Biome 포맷이 줄 바꿈 두 곳을 지적해 5199135로 맞췄다.
  - (b)·(c) 임시 커밋 37703c9(되돌림 1ae3a98): base `bff.yaml` 파드 spec에 `hostnameOverride: bff`, `kubernetes_version` 기본값 `"1.34"`.
    checks job은 Render production overlay를 포함해 앞 단계가 모두 성공하고 새 키 검사 단계만
    `Deployment tooday/bff: spec.template.spec.hostnameOverride: 쿠버네티스 1.33 PodSpec에 없는 키다` 한 줄로 실패했다(job 156211389923).
    terraform job은 바인딩 단계만 `variable "kubernetes_version"의 기본값이 정확히 "1.33"이어야 한다(지금: "1.34")`로 실패했다(job 156211389975).
  - (d) 워크로드 종류별 ephemeralContainers 검증 경로는 위 배경 표의 v1.33.13 소스 행으로 확인했다.
- 2026-12-20: 리뷰 R1(필드 표 테스트가 길이·중복만 봐서 `hostIPC`→`hostIpc`처럼 길이를 지키는 오타가 통과한다)을 받아, 손으로 옮긴 표를 없애고
  태그와 sha256으로 고정한 OpenAPI 원문에서 허용 목록을 읽도록 바꿨다(위 작업 내용 1~4). 로컬 `bun test ./scripts/ci/` 821 pass.
  변이 15개가 모두 테스트를 실패시켰다: 빈 properties 허용, properties 비객체 허용, Container 스키마 없어도 통과, 키 소문자화,
  해시 대소문자 무시·trim·접두 비교, 태그 v 생략·패치 앞 0·아무 글자 허용, 컨테이너에 PodSpec 목록, initContainers에 PodSpec 목록,
  OpenAPI 오류 무시, 비지 않은 ephemeralContainers 허용, ephemeralContainers 참조를 다시 읽음.
- 2026-12-20: R1 CI 실측(PR #236).
  - (a)·(b) 5e18f9a: 받기 단계가 `sha256 752ac799…5c03이 일치하는 1972821바이트`를 저장했고, 실제 production 렌더가
    `키가 쿠버네티스 1.33 스키마(kubernetes v1.33.13 api/openapi-spec/v3/api__v1_openapi.json) 안에 있고`로 통과했다. 모든 job 초록.
  - (c) 임시 커밋 de56736: 데이터 sha256 마지막 글자를 바꾸자 checks job은 받기 단계만 `sha256이 정확히 …85c04이어야 한다(지금: …85c03)`로
    실패했다(job 156217800491).
  - (d) 임시 커밋 22368e9(sha256 되돌림 + base `bff.yaml`에 `hostnameOverride: bff`, 되돌림 5a22473): 받기 단계는 성공하고 키 검사 단계만
    실제 OpenAPI 기준 `spec.template.spec.hostnameOverride: 쿠버네티스 1.33 PodSpec에 없는 키다`로 실패했다(job 156218782463).
- 2026-12-20: 아키텍처 권장으로 출처 데이터 파일 이름을 내용에 맞게 `pod-spec-fields.ts` → `pinned-kubernetes-openapi.ts`로 바꾸고
  import·문서 이름을 함께 고쳤다. 위 기록 중 앞선 작업 로그의 `pod-spec-fields.ts`는 그때의 이름이다.
