# T218 — 렌더한 리소스의 Argo CD 동기화 순서(설정·비밀 → 마이그레이션 Sync 훅 Job → 앱)를 CI에서 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

배포 순서 불변식 "설정·비밀(웨이브 -1) → 마이그레이션 Job(웨이브 0, Sync 훅) → Deployment(웨이브 1)"은 문서와 매니페스트 주석에만 있다.
`deploy/k8s/base/bff-migrate-job.yaml` 1~5행, `docs/operations/deployment.md` 80행, `docs/conventions/db-migrations.md` 9~11행,
base `bff.yaml`·`web.yaml` 7행, production `external-secret.yaml` 8행·`kustomization.yaml` 20~22행.

T216은 웨이브가 정규형 정수인지만 본다(deployment.md "웨이브 사이 순서 … 확인하지 않는다"). 웨이브 주석 하나를 빼거나 숫자를 바꾸면 오류 없이 순서가 무너진다.
예: production `kustomization.yaml`의 `generatorOptions`를 지우면 생성 ConfigMap 웨이브가 0이 되어 마이그레이션 Job과 같은 웨이브가 된다.
Job이 설정·비밀보다 먼저 돌거나, 새 코드가 마이그레이션보다 먼저 뜨면 배포가 실패하거나 데이터 정합성이 깨진다.

### 근거 (Argo CD v3.2.1 = gitops-engine 13d5172, T214·T216과 같은 버전. 원문을 직접 열어 행 번호를 확인)

| 사실 | 출처 |
| --- | --- |
| 동기화 순서는 단계(phase) → 웨이브 → 종류 → 이름. 단계 순서는 PreSync -1, Sync 0, PostSync 1, SyncFail 2. 웨이브는 같은 단계 안에서만 순서를 정한다 | gitops-engine `pkg/sync/sync_tasks.go` 15~20행, 80~110행 `Less` |
| 훅이 아니면 Sync 단계, 훅이면 훅 종류의 단계(Sync 훅은 Sync 단계). 그래서 일반 리소스와 Sync 훅은 웨이브만으로 순서가 정해진다 | `pkg/sync/sync_phase.go` 10~28행, `pkg/sync/hook/hook.go` 26~32행 |
| 웨이브는 `strconv.Atoi`로 읽고, 실패하거나 주석이 없으면 `helm.sh/hook-weight`, 그다음 0 | `pkg/sync/syncwaves/waves.go` 12~21행, `pkg/sync/hook/helm/weight.go` 10~19행, Argo CD `docs/user-guide/sync-waves.md` 54행 "Hooks and resources are assigned to wave 0 by default" |
| 다음 웨이브로 넘어가는 조건: 여러 웨이브면 실행 중 태스크를 기다리고(훅은 항상 기다림), 끝났지만 실패한 태스크가 있으면 동기화 실패 | `pkg/sync/sync_context.go` 494~501행, 539~543행, `sync-waves.md` 68~79행 |
| Job은 완료 전 Progressing, ExternalSecret은 Ready 조건 전 Progressing → -1 웨이브 ExternalSecret이 Ready가 되어야 0 웨이브로 간다 | `pkg/health/health_job.go` 30~58행, Argo CD `resource_customizations/external-secrets.io/ExternalSecret/health.lua` 1~20행 |
| 일반 리소스 Job은 새 이미지 태그를 적용하지 못한다: Job 수정 검증이 `spec.template` 변경을 거부한다 | Kubernetes v1.33.0(EKS 기본, `deploy/terraform/variables.tf`) `pkg/apis/batch/validation/validation.go` 623~635행 `ValidateJobSpecUpdate` → 637~663행 `validatePodTemplateUpdate` |
| 훅 + 삭제 정책 BeforeHookCreation은 동기화마다 이전 Job을 지우고 새로 만든다(기본 정책도 BeforeHookCreation) | `sync-waves.md` 47행, `pkg/sync/hook/delete_policy.go` 22~24행 |
| 워크로드 종류: Deployment·ReplicaSet(옛 ReplicationController), StatefulSet, DaemonSet, Job·CronJob, 그리고 Pod | Kubernetes 문서(kubernetes/website) `content/en/docs/concepts/workloads/_index.md` 31~55행, gitops-engine `sync_tasks.go` 51~59행 종류 목록 |
| Namespace는 정렬 뒤 처음 참조하는 리소스의 자리로 당겨진다 — 순서 검사 대상이 아니다 | `sync_tasks.go` 112~119행 `adjustDeps` |

- 지금 production 렌더: 생성 ConfigMap 2개 웨이브 -1(`generatorOptions`), ExternalSecret -1, Job `bff-migrate` 0 + `hook: Sync`, Deployment `bff`·`web` 1.
  그 밖(Namespace·Service·PDB·HPA·NetworkPolicy·Ingress)은 웨이브 주석이 없다(0).
- Argo CD는 `+1`·`01`도 정수로 읽지만, 이 검사는 T216과 같은 정규형 정수만 받는다(같은 정규식 한 곳).

## 작업 내용

### 1. 공유 추출 (같은 규칙 두 벌 금지)

- `scripts/ci/argocd-sync-order.ts`(새): 웨이브 주석 키 `syncWaveKey`, 훅 주석 키 `hookKey`, 값 `syncHook`(`Sync`),
  정규형 웨이브 정규식 `canonicalWave`(T216의 `/^(0|-?[1-9][0-9]{0,8})$/` 그대로)와 그 설명 문장 `canonicalWaveDescription`.
  설명 문장도 옮긴 것은 두 검사가 같은 규칙을 같은 말로 설명하게 하려는 것이다(T216 오류 문장은 그대로).
- `scripts/ci/rendered-manifest.ts`: T216의 `ResourceKind` 타입과 "apiVersion·kind 둘 다 같은가" 판정(`isKind`)을 옮겼다.
- `check-argocd-resource-annotations.ts`(T216)는 이것들을 가져다 쓴다. `check-argocd-resource-annotations.test.ts`를 고치지 않고 통과한다.

### 2. 검사: `scripts/ci/check-argocd-sync-order.ts <렌더 파일>`

YAML 읽기는 `rendered-manifest.ts`의 `readResources`·`renderedManifestArgument`·`metadataOf`·`nameOf`를 쓴다.

단계 표(파일 머리의 데이터 한 곳, 순서대로, 행마다 이름·종류·실행 방식·이유):

| 단계 | 종류(apiVersion kind) | 실행 방식 |
| --- | --- | --- |
| 설정·비밀 | `v1 ConfigMap`, `v1 Secret`, `external-secrets.io/v1 ExternalSecret` | 일반 리소스(`argocd.argoproj.io/hook` 없음) |
| 마이그레이션 | `batch/v1 Job` | Sync 훅(`hook` 값이 정확히 `Sync`) |
| 앱 | `apps/v1 Deployment` | 일반 리소스 |

규칙(오류는 모두 모아 한 줄씩 `::error file=<파일>::<Kind> <namespace>/<name>: <이유>`):

1. 순서 종류 이름(단계 종류 이름 ∪ 워크로드 종류 이름 Deployment·ReplicaSet·StatefulSet·DaemonSet·Job·CronJob·Pod·ReplicationController)을
   **종류 이름만으로** 고른 리소스는 단계 표의 apiVersion·kind와 정확히 같아야 한다. 아니면 "동기화 단계가 정해지지 않았다 — 검사를 넓히는 변경이 먼저 필요하다"(`widen`).
2. 실행 방식: 설정·비밀·앱 단계 리소스에 `hook`이 있으면 거부, 마이그레이션 단계 리소스는 `hook` 값이 정확히 `Sync`(없음·`PreSync`·`Sync,PostSync`·`" Sync"`·`sync` 거부).
3. 웨이브: 주석이 없으면 0, 있으면 정규형 정수 문자열이어야 한다. 아니면 "웨이브 정수로 읽을 수 없다" — Argo CD처럼 0으로 떨어뜨려 계속하지 않는다.
4. `metadata.annotations`가 객체가 아니면 거부(T216과 같은 문장).
5. 단계마다 리소스가 하나 이상. 없으면 "<단계> 단계 리소스(<종류>)가 렌더에 없다 — <이유>". Job이 없으면 마이그레이션이 영영 돌지 않는다(BFF Pod는 부팅 때 돌리지 않는다).
6. 이웃 단계 i, i+1의 모든 쌍 (a ∈ i, b ∈ i+1)에서 웨이브(a) < 웨이브(b). 어긴 쌍마다 한 줄. 이웃 비교와 단계 비어 있지 않음으로 전체 순서가 선다.

그 밖의 종류(Namespace·Service·PDB·HPA·NetworkPolicy·Ingress 등)의 웨이브는 보지 않는다.
통과 줄에 리소스 수, 순서 대상 수, 단계별 개수·웨이브 범위를 적는다.

전제: `helm.sh` 주석(`hook`·`hook-weight`)은 같은 job의 T216 단계가 거부하므로 다시 읽지 않는다.

### 3. CI: `.github/workflows/test.yml` checks job

"Argo CD resource annotations" 검사 단계 바로 뒤에 `Argo CD sync order tests`(`bun test ./scripts/ci/check-argocd-sync-order.test.ts`)와
`Argo CD sync order (rendered production overlay)`(`bun scripts/ci/check-argocd-sync-order.ts "$RUNNER_TEMP/production.yaml"`)를 둔다. 단계 키는 `name`·`run`뿐이다.
`rendered-manifest.test.ts`의 `renderedChecks`에 새 검사를 한 줄 더했고, 새 테스트 파일은 테스트 단계가 검사 단계 앞인지 고정한다.

### 4. 문서

`docs/operations/deployment.md` "동기화 순서" 절에 CI가 확인하는 것과 확인하지 않는 것을 적고, Argo CD 문단의 "확인하지 않는다" 목록에서 "웨이브 사이 순서"를 뺐다.
`db-migrations.md`는 그대로다.

### 한계

- 클러스터에서 바꾼 주석·리소스, `deploy/k8s/overlays/local`은 보지 않는다. 순서 밖 종류(Service·HPA 등)의 웨이브는 보지 않는다.
- ExternalSecret이 만드는 Secret의 실제 준비는 ESO와 Argo CD `health.lua`(Ready 조건)에 기댄다. Job 이미지가 Deployment와 같은 태그인지(images 커밋 흐름)는 보지 않는다.
- `helm.sh` 주석은 T216이 막는다는 전제다. 같은 웨이브 안 순서(종류·이름 정렬)는 보지 않는다.
- 동기화 옵션 `ApplyOutOfSyncOnly`·선택 동기화(훅이 돌지 않는다, `sync-waves.md` 35행)는 T214 허용 목록의 몫이다.

### 기각한 대안

- 웨이브 값만 고정(`-1`·`0`·`1`): 단계 안에서 웨이브를 나누거나 간격을 두는 정당한 변경까지 막는다. 단계 사이 관계만 고정한다.
- 워크로드 종류를 허용(검사 밖): StatefulSet 등을 더하면 순서 밖으로 조용히 빠진다. 단계 표에 없는 워크로드는 기본 거부해 표를 넓히게 한다.
- 정수로 읽지 못한 웨이브를 0으로: Argo CD가 하는 일이지만, 그 자체가 순서를 바꾸는 오류라 실패로 둔다.

## 완료 기준

- [x] 새 테스트 61 pass, `scripts/ci` 전체 437 pass. `check-argocd-resource-annotations.test.ts` 무수정 통과, `rendered-manifest.test.ts`는 `renderedChecks` 한 줄만 바뀜.
- [x] 검사·CI 변이가 모두 1개 이상 실패한다(작업 로그 표).
- [x] 끝까지(CI 임시 커밋): production 렌더에 (a) `generatorOptions` 삭제 (b) base `bff.yaml` 웨이브 `"0"` (c) `bff-migrate-job.yaml` hook 줄 삭제 (d) `external-secret.yaml` 웨이브 `"1"`을 넣으면
  새 단계만 실패하고 네 원인이 모두 오류에 나온다. 같은 커밋에서 T212·T214·예산·ALB·T216 단계는 통과한다. 되돌린 뒤 새 단계가 main 렌더를 통과하고 최종 diff에 `deploy/`가 없다.

## 대화 기록

> **사용자**: 두 회차 진행하자

## 작업 로그

- 2026-12-20: 아키텍처 설계(70회차 PR 1)를 main 코드·gitops-engine 13d5172·Argo CD v3.2.1·Kubernetes v1.33.0·kubernetes/website 원문과 대조했다. 이견 없이 동의했다.
- 2026-12-20: 구현. 새 테스트 55 pass, `scripts/ci` 전체 431 pass(기존 테스트는 `renderedChecks` 한 줄 외 무수정).
- 2026-12-20: 검사·CI 변이 모두 실패(스크립트는 저장소 밖, 프로젝트 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE3S3EBW9rwN9XbeAw1S7YMn/T218-mutations.py.txt`).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 `<`를 `<=`로 | 10 |
  | M2 앞 단계 첫 리소스만 비교 | 2 |
  | M3 뒤 단계 첫 리소스만 비교 | 1 |
  | M4 단계 쌍 첫 하나만(설정·비밀 → 마이그레이션) | 6 |
  | M5 설정·비밀 비어 있음 검사 삭제 | 1 |
  | M6 마이그레이션 비어 있음 검사 삭제 | 1 |
  | M7 앱 비어 있음 검사 삭제 | 2 |
  | M8 웨이브 주석 없음을 0으로 치지 않고 건너뜀 | 2 |
  | M9 정규형 대신 `Number()` | 4 |
  | M10 정규형 대신 `parseInt` | 5 |
  | M11 훅 검사 삭제 | 8 (리뷰 반영 뒤 14) |
  | M12 훅 값 `includes` | 4 |
  | M13 훅 값 `trim` 뒤 비교 | 1 |
  | M14 설정·비밀·앱 단계 훅 금지 삭제 | 2 (리뷰 반영 뒤 8) |
  | M15 종류 비교를 `apiVersion`만 | 6 |
  | M16 종류 비교를 `kind`만 | 5 |
  | M17 워크로드 종류 기본 거부 삭제 | 6 |
  | M18 첫 오류에서 멈춤 | 2 |
  | M19 `annotations`가 `null`이면 빈 객체로 | 3 |
  | M20 검사 단계를 test.yml에서 뺌(`rendered-manifest.test.ts`) | 1 |
  | M21 검사 단계를 test.yml에서 뺌(새 구조 테스트) | 1 |
  | M22 테스트 단계를 검사 단계 뒤로 | 1 |
  | M23 공유 정규식 앵커 삭제(T218 테스트) | 5 |
  | M24 공유 정규식 앵커 삭제(T216 테스트) | 10 |
  | M25 설정·비밀·앱 단계에서 `Sync` 훅만 금지(리뷰 반영 뒤) | 6 |
  | M26 설정·비밀·앱 단계에서 빈 hook 값 허용(리뷰 반영 뒤) | 2 |
  | M27 설정·비밀·앱 단계에서 `Skip` 허용(리뷰 반영 뒤) | 2 |
- 2026-12-20: PR #232 첫 커밋의 checks job에서 새 검사가 실제 production 렌더를 통과했다
  (`리소스 15개 중 동기화 순서 대상 6개가 단계 순서를 지킨다 — 설정·비밀 3개 웨이브 -1, 마이그레이션 1개 웨이브 0, 앱 2개 웨이브 1`). 같은 커밋의 다른 job도 모두 통과했다.
- 2026-12-20: 끝까지 실측. 임시 커밋 `9a990a0`이 (a) production `kustomization.yaml`의 `generatorOptions` 삭제 (b) base `bff.yaml` 웨이브 `"0"`
  (c) `bff-migrate-job.yaml`의 `hook: Sync` 줄 삭제(`hook-delete-policy`는 남김) (d) `external-secret.yaml` 웨이브 `"1"`을 넣었다.
  새 검사 단계만 실패했고 오류는 다섯 줄이다: Job hook 없음, 생성 ConfigMap 둘(`bff-config`·`web-config`, 웨이브 0)이 Job(0)보다 앞이 아님, ExternalSecret(1)이 Job(0)보다 앞이 아님, Job(0)이 Deployment bff(0)보다 앞이 아님.
  같은 job의 render source·sync policy·렌더·예산·ALB·T216 주석 단계와 그 테스트는 모두 통과했다(T216은 웨이브 값이 정수인지만 보므로 통과가 맞다).
  https://github.com/load28/tooday/actions/runs/50564972432/job/156023798243
  바로 되돌렸고 main과 비교한 `deploy/` diff는 없다.
- 2026-12-20: 리뷰(PR #232 코멘트) 둘에 모두 동의해 반영했다(검사 코드는 그대로).
  R1: 설정·비밀·앱 단계의 "훅이 아니어야 한다"가 `"Sync"` 한 값으로만 테스트돼 M25~M27이 통과했다. ConfigMap·Deployment × `"Sync"`·`"PreSync"`·`"Skip"`·`""` 표로 넓혔다.
  빈 값은 `hook.go` 26~32행 `IsHook`이 키만 보고 훅으로 치지만 `Types`가 비어 `sync_phase.go` 12~25행에서 단계가 없어 적용되지 않고, `Skip`은 11행에서 바로 빠진다.
  R2: deployment.md 문장을 "나머지 단계는 `argocd.argoproj.io/hook` 주석이 없어야 한다(`helm.sh` 훅 주석은 T216 검사가 거부한다)"로 실제 범위에 맞췄다.
  새 테스트 61 pass, `scripts/ci` 전체 437 pass, 변이 27개 모두 실패.
