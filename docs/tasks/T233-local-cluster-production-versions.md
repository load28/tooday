# T233 — 로컬 클러스터를 운영 설정이 가리키는 쿠버네티스 마이너와 metrics-server·Argo CD 버전으로 띄운다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

`scripts/local-cluster.sh`는 운영과 같은 구조를 로컬에서 재현한다고 하지만 버전은 운영과 상관없이 정해졌다(main 7927718).

- 쿠버네티스: `deploy/local/kind.yaml`에 노드 이미지가 없어, 설치한 kind의 기본 이미지로 떴다.
- metrics-server: `releases/latest/download/components.yaml`, Argo CD: `stable` 브랜치의 `install.yaml`. 둘 다 실행한 날의 최신이다.

그래서 운영 버전을 바꿔도 로컬은 따라가지 않았고, 어긋나도 알려 주는 것이 없었다. 77회차 아키텍처 설계가 이 태스크를 정했다
(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRE7xMGkbkDpHUsEUxjtrAFJg/working-notes.md`). 같은 회차의 T232와 동시에 진행했다.

같은 스크립트의 `up`은 배포에 성공해도 항상 종료 코드 1로 끝났다. docker·kind·kubectl을 빈 명령으로 바꿔 돌리면 "준비 완료" 뒤에 `manifest: unbound variable`이 나온다(bash 5.2.21).
`deploy`가 건 `RETURN` trap이 `deploy`가 끝난 뒤에도 남아 `up`이 끝날 때 한 번 더 돌고, 그때는 `deploy`의 지역 변수 `manifest`가 없다. 종료 코드가 늘 1이면 "운영 버전으로 끝까지 뜬다"를
테스트도 실측도 확인할 수 없어 이 태스크에서 함께 고친다.

근거 원문(2026-12-22에 직접 받아 확인):

| 대상 | 원문 | 내용 |
| --- | --- | --- |
| kind 노드 이미지 | kind `v0.33.0` `site/content/docs/user/configuration.md` 276행 | 노드의 이미지로 쿠버네티스 버전을 정하고 "Please include the `@sha256:` image digest … from the image in the release notes" |
| v1.37.0 이미지 | 같은 태그 `pkg/apis/config/defaults/image.go` | 기본 이미지가 `kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5` |
| YAML 앵커 | 같은 태그 `pkg/internal/apis/config/encoding/load.go` 23·89~93행 | `go.yaml.in/yaml/v3` 디코더와 `KnownFields(true)`로 읽는다 |
| metrics-server | `releases/download/v0.9.2/components.yaml`(sha256 `2c8b89d7…f504`) | 이미지가 `registry.k8s.io/metrics-server/metrics-server:v0.9.2` |
| Argo CD | argo-cd `v3.6.7` `docs/operator-manual/upgrading/overview.md` 23행, `docs/getting_started.md` 19행 | 버전 고정 주소는 `argo-cd/<version>/manifests/install.yaml`. "Using a pinned version (like `v3.2.0`) is recommended for production" |

kind 릴리스 페이지는 이 작업 환경에서 열리지 않아(403) 노드 이미지는 위 소스의 기본값으로 확인했다.

## 작업 내용

목적 하나: 로컬 클러스터가 운영 설정이 가리키는 쿠버네티스 마이너와 metrics-server·Argo CD 버전으로 뜨고, 어긋나면 CI가 실패한다.

1. 버전의 원천은 운영 설정 하나다. Argo CD는 `deploy/terraform/argocd-values.yaml`, metrics-server는 새 `deploy/terraform/metrics-server-values.yaml`에서 실행할 때 읽는다.
   metrics-server 태그는 `addons.tf`의 HCL 리터럴이라 로컬이 읽을 수 없어 Argo CD와 같은 구조(파일 하나를 values로)로 옮겼다. 값은 `v0.9.2` 그대로다.
   쿠버네티스는 패치와 다이제스트를 kind 릴리스가 정해 같은 값을 읽을 수 없으므로 `kind.yaml`에 이미지를 적고 태그의 마이너를 `scripts/ci/pinned-kubernetes-openapi.ts`와 비교한다.
2. `scripts/local-cluster-version.ts <node|metrics-server|argocd> <파일>`(새): 버전을 stdout에, 오류를 stderr에 쓴다. 셸이 stdout을 변수로 받으므로 오류를 stdout에 쓰면 사라진다.
3. `scripts/ci/image-tag.ts`(새): `argocd-support.ts`의 "정확히 이 경로의 태그 하나" 읽기를 경로를 받는 `readOnlyImageTag`로 옮겨 두 values 파일이 함께 쓴다. Argo CD 쪽 문구와 기존 테스트는 그대로다.
4. `scripts/local-cluster.sh`:
   - `up`은 새로 만든 클러스터든 이미 있는 클러스터든, 뜬 노드의 버전이 `kind.yaml`의 태그와 하나라도 다르면 설치하지 않고 멈춘다. 지우면 로컬 DB가 사라지므로 자동으로 지우지 않는다.
   - `deploy`는 서브셸 함수와 `EXIT` trap을 쓴다. 정리의 범위가 함수와 같아 `up`에서 다시 돌지 않고, 중간에 실패해도 임시 파일을 지운다. `trap - RETURN`을 더하는 방법은 실패 경로를 못 막는다.
   - 버전 변수는 `local` 선언과 대입을 나눈다. `local x="$(…)"`는 명령이 실패해도 멈추지 않는다.
5. `tests/chart_versions.tftest.hcl`: metrics-server 릴리스의 values가 `metrics-server-values.yaml`과 같다는 assert. 없으면 `addons.tf`를 리터럴로 되돌렸을 때 로컬만 옛 파일을 읽는다.
6. `scripts/local-cluster.test.ts`(새)와 checks job 단계. 아키텍처 시안에 버전 읽기 실패, 배포 중간 실패 때의 임시 파일, CI 단계 연결 테스트를 더했다.
   버전 읽기 실패 테스트는 구성요소마다 돈다. 대입을 하나만 합친 변이도 잡아야 하기 때문이다.
7. `docs/operations/deployment.md`: 로컬 버전의 원천·멈추는 조건·운영과 같지 않은 것, metrics-server 태그의 새 자리와 덮어쓰기를 남기는 이유, 쿠버네티스 버전을 올릴 때 함께 바꾸는 노드 이미지.

고르지 않은 것:

- 로컬도 Helm 차트로 설치: 로컬에 helm이 새로 필요하고, metrics-server 차트 버전은 `addons.tf` 리터럴이라 읽을 수 없다.
- 로컬용 버전 파일을 따로 두고 CI로 묶기: 원천이 둘이 되어 올릴 때마다 두 곳을 고친다.
- `kind create cluster --image`: 이미지가 셸에 들어가고 `kind.yaml`만 보고는 버전을 알 수 없다.

하지 않은 것: 버전 값 변경, metrics-server patch의 `|| true`, 매니페스트와 이미지의 다이제스트 고정, `deploy`·`argocd`의 노드 버전 확인.

## 완료 기준

- [x] 새 테스트 통과, 기존 argocd-support·components 테스트는 고치지 않고 통과
- [x] 코드 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] CI 임시 클러스터에서 `up` 두 번과 `argocd` 성공, 다른 버전의 클러스터에서 `up`이 멈춤
- [x] 임시 커밋 되돌림(모든 job이 초록인지는 PR 검사로 확인한다)

### 리뷰 반영

- R1: 노드 버전 확인이 이미 있는 클러스터에만 있어, `kind.yaml`의 태그만 바꾸고 다이제스트를 그대로 두면 새 클러스터가 옛 버전으로 떠도 `up`이 성공했다.
  실제로 뜨는 것은 다이제스트가 정하기 때문이다. kind는 `이름:태그@sha256:…`를 그대로 `docker pull`에 넘기고(kind `v0.33.0` `pkg/cluster/internal/providers/docker/images.go` 86~91행),
  Docker는 다이제스트가 있으면 태그를 조회하지 않는다(moby `v28.5.2` `distribution/pull_v2.go` `pullTag`). 확인을 `if`/`else` 뒤로 옮겨 두 경로가 같은 확인을 지나게 했다.
  다시 만들어도 같은 버전이 뜨는 경우가 있으므로 오류는 태그와 다이제스트부터 확인하라고 안내한다. 대기나 재시도는 더하지 않았다.
  노드가 하나도 보이지 않으면 빈 값이 기대 버전과 달라 멈추고, 조회가 실패하면 `pipefail`과 `set -e`로 멈춘다. 둘 다 테스트로 고정했다.
- S1: 다이제스트 뒤에 글자가 붙은 노드 이미지를 테스트 표에 더했다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> - **원문:** 노드 이미지 v1.37.0 다이제스트는 kind v0.33.0 소스의 기본값과 같습니다. metrics-server v0.9.2와 Argo CD v3.6.7 매니페스트의 이미지 태그와 sha256도 노트와 같습니다. CI 러너에는 kind 0.33.0과 kubectl 1.37.3이 있습니다.
> - **확인 못 한 것:** kind 릴리스 페이지는 이 환경에서 403으로 막힙니다. 실측 4번에 쓰는 v1.36.4 다이제스트는 CI에서 그 이미지로 뜬 노드의 버전을 보고 확인하겠습니다.
>
> 시안에서 두 가지를 더합니다.
>
> 1. **버전 읽기 실패 테스트:** 버전을 읽지 못하면 up과 argocd가 아무것도 만들지 않고 멈추는지 고정합니다. 시안에는 `local x="$(…)"`로 합쳐 실패가 숨는 변이를 잡는 테스트가 없습니다.
> 2. **노트에 있지만 시안에 빠진 테스트:** 배포가 중간에 실패할 때의 임시 파일 정리와 CI 단계 연결도 고정합니다.

> **Claude(개발)**: 실측 네 가지 중 세 번째(Argo CD)에서 파드 하나가 뜨지 않아 원인을 먼저 보고합니다. 버전 변경 때문은 아닌 것으로 보이며, 나머지 실측은 통과했습니다.
>
> - **원인:** argocd-redis 파드가 public.ecr.aws에서 이미지를 받지 못했습니다. 이 작업 환경에서 같은 이미지를 요청해도 429 "Data limit exceeded"가 나와, 익명 다운로드 한도로 추정합니다.
> - **Argo CD 결과:** 명령은 종료 코드 0으로 끝났고, Argo CD 이미지는 모두 v3.6.7입니다.
> - **나머지 실측:** 새 클러스터와 두 번째 up은 종료 코드 0이고 노드 셋이 v1.37.0입니다. v1.36.4 클러스터에서는 up이 멈췄습니다.
>
> Argo CD만 새 러너에서 다시 돌리고 있습니다. HPA가 지표를 읽는지도 함께 확인합니다.

> **Claude(코디네이터, 아키텍처 대조 전달)**: #248 아키텍처 대조 결과를 전합니다. 필수 지적은 없고 권장이 1건입니다.
>
> S1(권장): 노드 이미지 다이제스트 뒤에 글자가 더 붙은 경우를 막는 테스트가 없습니다. 지금 코드 동작은 맞고, 테스트 표에 한 줄을 더하면 된다고 합니다. [중략]

> **Claude(코디네이터, 리뷰 전달)**: #248 리뷰 결과를 전합니다. 필수 1건(R1), 권장 1건(S1)입니다. S1은 이미 준비하신 한 줄과 같습니다. 근거와 재현 방법은 리뷰가 PR #248에 남긴 코멘트에 있습니다.
>
> R1(필수, 리뷰 주장): up이 새로 만든 클러스터의 노드 버전을 확인하지 않습니다. kind.yaml에서 태그만 올리고 다이제스트를 그대로 두면 옛 버전으로 뜨는데도 CI가 통과하고 up이 종료 코드 0으로 끝납니다. 이미지에 다이제스트가 있으면 Docker가 태그를 보지 않는다는 근거(kind v0.33.0, Docker v28.5.2 소스)입니다. 리뷰가 제안한 방향은 require_node_version을 if/else 뒤로 옮겨 새 클러스터와 기존 클러스터가 같은 확인을 지나게 하고, 테스트·오류 문구·문서 문장을 맞추는 것입니다. 리뷰는 도구 대역으로 재현했고 실제 kind로는 돌리지 않았습니다.
>
> 근거를 직접 확인하고 동의하면 S1과 함께 반영해 주세요. 새 클러스터 up은 CI 임시 커밋으로 다시 재고, 가능하면 태그만 새것이고 다이제스트는 옛것인 경우에 up이 실제로 멈추는지도 같은 실측에서 확인해 주세요. 임시 커밋은 되돌립니다(force-push 금지). 새로 만든 클러스터가 맞지 않을 때의 오류 문구는 그 상황에서도 맞는 안내여야 합니다. [중략]

> **Claude(코디네이터, 아키텍처 의견 전달)**: R1에 대한 아키텍처 의견을 전합니다. 이견 없음, 확인을 if/else 뒤로 옮기는 방향에 동의합니다. 반영할 때 두 가지를 지켜 달라고 합니다.
>
> 1. 오류 문구: 새로 만든 클러스터에서 버전이 다르면 다시 만들어도 같은 결과가 나옵니다. 그래서 kind.yaml의 태그와 다이제스트가 같은 이미지인지 보라는 안내가 꼭 필요합니다.
> 2. 확인 시점: 생성 직후에 확인하고, 대기나 재시도 코드는 더하지 않습니다. 모든 노드가 같은 이미지라 먼저 보이는 노드로 판정이 맞다는 근거입니다.
>
> 제가 하나 덧붙입니다. 2번은 노드가 하나 이상 보일 때만 성립합니다. 노드 목록이 비었거나 조회가 실패하면 통과로 처리되지 않는지 코드와 테스트로 확인해 주세요. 이미 막혀 있으면 그 근거만 보고에 적으면 됩니다.

## 작업 로그

- 2026-12-22: 위 근거 원문을 직접 받아 확인하고, main의 스크립트로 `up`의 종료 코드 1을 재현했다.
- 2026-12-22: 코드 변이 23개(주소를 `latest`·`stable`로 되돌림, 다른 values 파일을 읽음, 노드 버전 확인 삭제·첫 노드만·달라도 계속, `--config` 삭제, `local`과 대입 합침 셋,
  `RETURN` trap 되돌림 둘, 임시 파일 정리 삭제, 워커 하나만 이미지 삭제, 다른 마이너, 다이제스트 삭제, 비교 규칙 약화 넷, 오류를 stdout으로, 운영 태그 `latest`, CI 단계 삭제)가 모두 테스트를 실패시켰다.
  `pinned-kubernetes-openapi.ts`의 버전만 `1.36`으로 바꿔도 로컬 클러스터 테스트가 실패한다.
- 2026-12-22: CI 임시 커밋(되돌림)으로 러너 안의 임시 kind 클러스터에서 쟀다. 러너의 도구는 kind v0.33.0, kubectl v1.37.4다.

  | 실측 | 결과 |
  | --- | --- |
  | `up`(새 클러스터) | 종료 코드 0, 남은 임시 파일 없음. 노드 셋이 v1.37.0, metrics-server 이미지 v0.9.2, `kubectl top nodes`가 세 노드의 값을 줬다 |
  | `up`(이미 있는 같은 버전) | 종료 코드 0 |
  | HPA(다른 러너의 새 클러스터) | bff·web 모두 CPU 지표를 읽었다(15%/70%, 17%/70%) |
  | `argocd` | 종료 코드 0. Argo CD 이미지를 쓰는 파드 다섯이 v3.6.7이고 Dex·Redis까지 파드 일곱이 모두 준비됐다 |
  | `kindest/node:v1.36.4` 클러스터에서 `up` | 종료 코드 1, "노드 버전이 v1.37.0여야 한다(지금: v1.36.4)", metrics-server는 설치되지 않았다 |

  `argocd`의 첫 실측에서는 Redis 파드가 public.ecr.aws의 429(Too Many Requests)로 이미지를 받지 못했다. 다른 러너에서 다시 돌려 위 결과를 얻었다.
  이 명령은 `argocd-server`의 롤아웃만 기다리므로 첫 실측에서도 종료 코드는 0이었다. Application 동기화 결과는 보지 않았다.
- 2026-12-22: 같은 임시 커밋에서 `terraform test`를 돌렸다. 바꾸지 않으면 9개 run이 통과하고, `addons.tf`를 `v0.9.1` 리터럴, `v0.9.2` 리터럴, `argocd-values.yaml`로 바꾼 변이 셋은
  모두 `metrics_server_values_only_pin_image_tag`를 실패시켰다.
- 2026-12-22: T232가 머지된 main을 머지 커밋으로 받았다. 충돌은 없었다.
- 2026-12-22: 리뷰 R1·S1을 원문으로 확인하고 모두 반영했다. 변이 7개(이미 있는 클러스터만 확인, 새 클러스터만 확인, 확인을 metrics-server 설치 뒤로, 빈 노드 목록을 통과로, 조회 실패를 통과로,
  노드 이미지 정규식의 앞·끝 고정 삭제)를 더해 30개가 모두 테스트를 실패시켰다.
- 2026-12-22: 같은 방법의 임시 커밋(되돌림)으로 다시 쟀다. 새 클러스터에서 `up`은 종료 코드 0이고 노드 셋이 v1.37.0이다. `kind.yaml`의 태그는 v1.37.0으로 두고 다이제스트만 v1.36.4 이미지의 것으로
  바꾸면 노드 셋이 실제로 v1.36.4로 떴고, `up`은 종료 코드 1로 멈춰 metrics-server를 설치하지 않았다.
