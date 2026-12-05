# T068 — 로컬 쿠버네티스 분산 환경 (kind + Argo CD)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

운영과 같은 형태(여러 BFF·웹 Pod, 롤링 배포, readiness, PreSync 마이그레이션 Job, Redis pub/sub)를 로컬에서 재현할 방법이 없다.
docker compose는 PostgreSQL·Redis만 띄운다.

## 작업 내용

- `deploy/local/kind.yaml`: 컨트롤 플레인 + 워커 2대(존 라벨 `local-a`·`local-b`), 호스트 3000·3002 → NodePort.
- `deploy/k8s/overlays/local`: base + 클러스터 안 PostgreSQL(StatefulSet)·Redis(`noeviction`), BFF·웹 각 3 Pod,
  NodePort 서비스, 낮춘 자원 요청. http라 `NODE_ENV=development`지만 drain·배포 전 마이그레이션·Redis 공유는 운영과 같게 켠다.
- `scripts/local-cluster.sh up|deploy|status|rollout|argocd|down`: 이미지 빌드 → kind 적재 → 인프라·설정 → 마이그레이션 Job 완료 대기 → 앱 롤아웃
  (Argo CD sync wave 순서를 흉내 낸다). `rollout`은 요청을 보내며 BFF를 롤링 재시작해 실패 수를 센다.
- `deploy/argocd/local.yaml`: 로컬 클러스터에서 GitHub main을 동기화하는 선택 경로.

## 완료 기준

- [x] `scripts/local-cluster.sh up`으로 클러스터·인프라·앱이 뜬다
- [x] BFF 2개 Pod가 Ready, `/ready` 200
- [x] 롤링 재시작 중 오류 없이 응답
- [x] 문서에 절차가 있다

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자
>
> [중략]
>
> **사용자**: 그리고 로컬에서 내가말한 분산 환경을 테스트할 수 있고 실제 클라우드에 배포할 수 있도록 셋팅을 해달라. aws에 배포할것이다.
>
> **Claude**: 로컬 분산 환경과 AWS 배포 설정 요청을 받았습니다. 진행 중인 마이그레이션 분리(T057)를 마무리한 뒤 이 두 가지를 새 태스크로 잡아 진행하겠습니다. [중략] 하나는 kind로 만드는 로컬 쿠버네티스 분산 환경(Argo CD 포함)이고, 다른 하나는 Terraform으로 만드는 AWS 인프라입니다.

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: kind 클러스터 `tooday`에서 확인 — BFF 3·웹 3 Pod Ready, 마이그레이션 Job 8개 적용 후 Complete,
  `/ready` 200(`database: ok`), 웹 `/login` 200. 한 Pod의 SSE가 다른 Pod에서 만든 태스크 신호를 받음(이벤트 5 = 접속 1 + 생성 4,
  생성 2건은 다른 Pod). `rollout`: 초당 약 20개 요청 216개 중 실패 0개. Argo CD 경로(`argocd`)는 GitHub 푸시 전이라 실행하지 않았다.
