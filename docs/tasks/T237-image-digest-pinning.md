# T237 — Argo CD·metrics-server 이미지를 다이제스트로 고정하고 태그와 같은 이미지인지 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

Terraform은 Argo CD와 metrics-server 이미지를 values 파일의 태그(`v3.6.7`, `v0.9.2`)로만 정했다(main 325cf8f의 `deploy/terraform/argocd-values.yaml`, `metrics-server-values.yaml`).
태그는 나중에 다른 이미지를 가리킬 수 있어, 저장소를 바꾸지 않아도 새 노드나 다시 뜨는 Pod가 다른 이미지를 받을 수 있다. 차트 묶음과 CI가 받는 원문은 이미 sha256으로 고정했지만 이 두 이미지는 남아 있었다.
79회차 아키텍처 설계가 이 태스크를 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE6vTmD7TGquQ52c7e9j9xcj/working-notes.md`).
같은 회차의 T236(PR 검사 단계 지키기)과 동시에 진행하고 T236이 먼저 머지된다.

근거 원문(2026-12-22에 확인):

| 대상 | 원문 | 내용 |
| --- | --- | --- |
| 태그와 다이제스트 | kubernetes/website `content/en/docs/concepts/containers/images.md` 43·68행 | "Tags can be moved to point to different images, but digests are fixed", "Image name with tag and digest. Only the digest will be used for pulling." |
| 매니페스트 받기 | opencontainers/distribution-spec `spec.md` "Pulling manifests" | `GET /v2/<name>/manifests/<tag>`, 받을 형식은 `Accept`로 알린다 |
| argo-cd 차트 10.20.12 | `templates/_common.tpl` `argo-cd.versionLabelValue`, `templates/argocd-server/deployment.yaml` 73행 | 이미지는 `<저장소>:<태그>`로 잇고 다이제스트를 따로 받는 값이 없다. 라벨은 쓸 수 없는 글자를 `-`로 바꾸고 63자로 자른다 |
| metrics-server 차트 3.14.0 | `templates/_helpers.tpl` `metrics-server.image` | `%s:%s`로 잇는다. 버전 라벨은 `appVersion`을 쓴다 |

레지스트리의 실제 응답(CI 러너에서 토큰 없이 GET, 2026-12-22):

| 이미지 | 응답 | 다이제스트 |
| --- | --- | --- |
| `quay.io/argoproj/argocd:v3.6.7` | 200, Docker manifest list, 아키텍처 4개 | `a7a33ec4006a976e962585ba7333777e5c065ba92e7860b4d5f8a91f6e826910` |
| `registry.k8s.io/metrics-server/metrics-server:v0.9.2` | 307 뒤 200, Docker manifest list, 아키텍처 5개 | `4d9d1c00911c693b5c17f5306c76955822a9c4b822ae6e8d37ff6829b5eadbd1` |

둘 다 본문 sha256, `Docker-Content-Digest` 헤더, `docker buildx imagetools inspect`의 `Digest`가 같았다. metrics-server 값은 레지스트리와 따로 관리되는 승격 목록
(kubernetes/k8s.io `registry.k8s.io/images/k8s-staging-metrics-server/images.yaml`)의 v0.9.2 값과도 같다(아키텍처 확인).

## 작업 내용

목적 하나: Terraform이 까는 두 이미지를 다이제스트로 고정하고, 적은 태그와 다이제스트가 같은 이미지인 것을 CI가 확인한다.

1. 두 values 파일의 태그 한 줄을 `v<주>.<부>.<패치>@sha256:<64자>`로 바꾼다. 버전은 그대로다.
2. `scripts/ci/image-tag.ts`: 태그와 다이제스트를 나눠 읽는다. `tag`는 지금처럼 `v3.6.7`만 주므로 지원 기간 검사, 릴리스 원문 받기, appVersion 비교, 로컬 클러스터 버전 읽기는 코드를 고치지 않았다. 다이제스트가 없으면 이 네 곳과 새 검사가 모두 실패한다.
3. `scripts/ci/check-image-digests.ts`(새): 레지스트리에서 그 태그의 매니페스트를 받아 sha256을 적은 다이제스트와 비교한다. 이미지 저장소는 고정한 차트 묶음의 `values.yaml`에서 읽는다(`helm-charts.ts`의 `readImageRepository`).
4. `scripts/ci/pinned-download.ts`: 한 파일을 받아 비교하는 `downloadPinned`를 내보내고, 받을 형식(`accept`)과 실패 종류(`unavailable`·`mismatch`)를 더한다.
5. `.github/workflows/test.yml` checks job: 테스트와 검사 단계 둘.
6. `deploy/terraform/tests/chart_versions.tftest.hcl`: metrics-server 태그 꼴에 다이제스트를 더한다.
7. `docs/operations/deployment.md`: 새 절 "이미지 다이제스트 고정"과 태그 꼴을 적은 곳들.

아키텍처 시안에서 고친 것:

- 시안은 다이제스트가 다를 때와 받지 못했을 때 같은 안내 문장을 붙였다. 받기 결과에 실패 종류를 담아, 다르면 태그와 다이제스트를 보라고, 받지 못했으면 404인지 레지스트리 장애인지 보라고 나눠 알린다.
- 본문을 받는 도중 연결이 끊기면 스택만 출력하고 실패했다(고정한 원문을 받는 다른 스크립트도 같았다). 연결 실패와 같은 `받을 수 없다` 문구로 실패하게 한다.
- 태그만 올린 경우, 두 다이제스트를 서로 바꿔 적은 경우, 200으로 다른 내용이 온 경우, 본문이 끊긴 경우의 테스트와 CI 연결 테스트를 더했다.

고르지 않은 대안: 다이제스트를 별도 고정 파일에 두기(까는 값은 values 파일에 있어야 해서 두 번 적게 된다), 응답 헤더 `Docker-Content-Digest`만 믿기(받은 내용으로 직접 잰다),
주간 실행에서만 보기(틀린 다이제스트가 머지된 뒤에야 안다), cosign 서명 확인(새 바이너리와 서명 저장소가 필요해 다음 후보로 둔다).

확인하지 않는 것은 `deployment.md` "이미지 다이제스트 고정" 절 끝에 적었다.

## 완료 기준

- [x] 두 레지스트리의 실제 응답 확인(위 표)
- [x] 실제 레지스트리로 통과하고, 다이제스트나 태그를 바꾸면 실패한다
- [x] 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] Helm 렌더 차이가 이미지 문자열과 Argo CD 버전 라벨뿐이다
- [x] terraform fmt·test, 타입 검사, Biome 통과(CI)

T236이 머지된 main을 받은 상태에서 T236의 새 테스트가 로컬에서 통과한다. CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

### 리뷰 반영

- 아키텍처 S1, 리뷰 R1의 2번: `deployment.md`의 "이 파일을 읽는 CI 검사가 모두 실패한다"가 실제보다 넓었다. `argocd-values.yaml`을 읽는 terraform test는 릴리스와 파일의 값이 같은지만 봐서 다이제스트가 없어도 통과한다. `image-tag.ts`로 읽는 검사로 좁혔다.
- 리뷰 R1의 1번: Dex를 이미지가 그대로인 Pod로 적었지만 init 컨테이너가 Argo CD 이미지를 쓴다(차트 10.20.12 `templates/dex/deployment.yaml` 195행). 라벨만으로 다시 뜨는 것은 Redis뿐이라고 고쳤다.
- 리뷰 S1: `accept`를 주지 않은 요청에도 목록 형식을 보내는 변이가 통과했다. `savePinned`의 요청 형식과 끊긴 본문을 `pinned-download.test.ts`에서 고정했다.
- 리뷰 S2: 컴포넌트별 이미지 저장소·태그의 차트 기본값은 보지 않는다는 한계를 `deployment.md`에 적었다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 레지스트리 응답 확인부터 CI 임시 커밋으로 시작합니다.
>
> 한 가지만 시안과 다르게 구현하려고 합니다. 시안은 다이제스트 불일치와 레지스트리 실패에 같은 안내 문장을 붙입니다. 저는 받기 결과에 실패 종류를 담아 안내를 둘로 나누겠습니다. 받는 도중 연결이 끊긴 경우도 스택 출력이 아니라 "받을 수 없다" 문구로 실패하게 하겠습니다.

## 작업 로그

- 2026-12-22: CI 임시 워크플로로 두 레지스트리의 응답을 확인했다(배경의 표).
- 2026-12-22: 같은 러너의 Helm 4.3.3으로 두 차트를 다이제스트 없이, 있게 렌더해 비교했다. 차이는 이미지 문자열(Argo CD 8줄, metrics-server 1줄)과 Argo CD `app.kubernetes.io/version` 라벨 63줄뿐이었다.
  라벨 값은 63자이고 글자로 끝난다. 셀렉터와 `checksum/` 주석은 그대로다. Pod 템플릿은 Argo CD의 Deployment 여섯·StatefulSet 하나·Redis 비밀 준비 Job, metrics-server Deployment에서 바뀐다.
- 2026-12-22: 실제 레지스트리로 검사 스크립트를 돌렸다. 적은 값은 통과했고 여덟 경우는 모두 실패했다: 이미지마다 다이제스트 한 글자, amd64 하나의 다이제스트, 태그만 `v3.6.6`·`v0.9.1`,
  두 태그를 없는 버전으로(HTTP 404), 두 다이제스트를 서로 바꿈.
- 2026-12-22: 로컬 변이 41개(아키텍처 23개, 개발 18개)가 모두 테스트를 실패시켰다. 개발 쪽은 불일치인데 통과, 실패 종류를 서로 바꿈, 끊긴 본문을 잡지 않음, 다른 이미지의 다이제스트와 맞아도 통과,
  한 오류만 보임, 저장소나 태그를 읽지 못해도 통과, 다이제스트 없는 태그 허용, CI 단계의 순서·인자 바꿈·실패 무시를 포함한다.
- 2026-12-22: `terraform test`에서 metrics-server 태그 변이 다섯(다이제스트 없음, 63자, 65자, 대문자, `v` 없음)이 모두 `metrics_server_values_only_pin_image_tag`에서 실패했고 바꾸지 않은 상태는 통과했다.
- 2026-12-22: 리뷰의 `accept` 변이를 더한 로컬 변이 42개가 모두 테스트를 실패시켰다.
- 2026-12-22: T236이 머지된 main을 머지 커밋으로 받았다. 충돌은 `index.md` 행뿐이었다. 새 두 단계는 scripts의 파일만 부르는 한 줄이라 `.github/pr-tool-steps.yml`을 고치지 않고 `pr-check-steps.test.ts`를 통과한다.
  두 단계의 삭제, `|| true`, 다른 폴더, `-t`, `env`, 없는 테스트 파일 이름으로 바꾸는 변이 일곱은 모두 그 테스트를 실패시켰다.
