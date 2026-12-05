# T062 — 컨테이너 이미지·쿠버네티스 매니페스트·Argo CD·ECR CI

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- 저장소에 Dockerfile, 쿠버네티스 매니페스트, Argo CD 앱 정의, 이미지 빌드·푸시 CI가 없다. 배포 워크플로는 GitHub Pages(`.github/workflows/deploy-pages.yml`)뿐이다.
- 운영 전제 중 문서에 없는 것: ALB 뒤 `BFF_TRUSTED_PROXY_HOPS`, Redis 축출 정책(TTL 있는 세션 키가 `volatile-lru`에 밀려날 수 있다),
  JWT 키 회전을 한 번의 배포로 하면 옛 Pod가 새 토큰을 검증하지 못해 401이 반복된다.

## 작업 내용

- `apps/bff/Dockerfile`(Bun, 운영 의존성만, 비루트, RDS CA 묶음 + `NODE_EXTRA_CA_CERTS`), `apps/web/Dockerfile`
  (Bun으로 빌드, `NITRO_PRESET=node-server`, Node로 실행), 루트 `.dockerignore`.
  - Bun 이미지 안에서 빌드하면 Nitro가 Bun 산출물을 만들어 Node에서 `Bun is not defined`로 죽는다 — 프리셋을 고정했다.
  - 공유 패키지의 `node_modules`(Bun 워크스페이스 링크)를 함께 옮기지 않으면 `valibot`을 못 찾는다 — kind 배포에서 발견해 고쳤다.
- `deploy/k8s/base`: BFF·웹 Deployment(probe 분리, 종료 시간, 비루트·읽기 전용 루트, topologySpread), Service, HPA, PDB,
  마이그레이션 Job, BFF NetworkPolicy(웹 Pod만 — SSR의 X-Forwarded-For 신뢰 범위, T058).
- 동기화 순서는 Argo CD sync wave: 설정·비밀(-1) → 마이그레이션 Job(0, Sync 훅) → Deployment(1).
  - 기각: PreSync 훅 — 일반 리소스보다 먼저 돌아 첫 배포 때 Job이 읽을 ConfigMap·Secret이 없다(교착).
- `deploy/k8s/overlays/production`: ALB Ingress(TLS, idle 60초, 대상 해제 지연 30초, 서비스별 헬스체크),
  readiness gate 네임스페이스 라벨, ExternalSecret(`tooday/production/bff`), 운영 설정(`BFF_TRUSTED_PROXY_HOPS=1`,
  `BFF_REQUIRE_TLS_BACKENDS=true`, `BFF_EXPECTED_REPLICAS=2`), NetworkPolicy에 VPC 대역 추가. 계정·도메인은 자리표시자.
- `deploy/k8s/cluster/cluster-secret-store.yaml`, `deploy/argocd/{project,production}.yaml`.
- `.github/workflows/images.yml`: OIDC로 ECR 푸시(액션 SHA 고정) → production overlay `newTag` 커밋(GitOps 승격).
- `docs/operations/deployment.md`: 첫 배포 순서, 운영 설정 표, Redis(`noeviction`·장애 동작), JWT 2단계 회전, 경보.

## 완료 기준

- [x] `docker build`가 두 이미지를 만든다
- [x] `kubectl kustomize`가 overlay를 렌더한다
- [x] 운영 문서에 전제·런북이 있다

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: 이미지·매니페스트·Argo CD·CI·운영 문서. 검증: 두 이미지 `docker build` 성공, BFF 이미지로 마이그레이션 실행,
  웹 이미지 `/robots.txt` 200, `kubectl kustomize`로 local·production overlay 렌더, kind 클러스터에 실제 배포(T068),
  images.yml YAML 파싱. AWS 실제 배포는 하지 않았다.
