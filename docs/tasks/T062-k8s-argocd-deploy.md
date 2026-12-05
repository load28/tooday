# T062 — 컨테이너 이미지·쿠버네티스 매니페스트·Argo CD·ECR CI

- 상태: 대기 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: -

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- 저장소에 Dockerfile, 쿠버네티스 매니페스트, Argo CD 앱 정의, 이미지 빌드·푸시 CI가 없다. 배포 워크플로는 GitHub Pages(`.github/workflows/deploy-pages.yml`)뿐이다.
- 운영 전제 중 문서에 없는 것: ALB 뒤 `BFF_TRUSTED_PROXY_HOPS`, Redis 축출 정책(TTL 있는 세션 키가 `volatile-lru`에 밀려날 수 있다),
  JWT 키 회전을 한 번의 배포로 하면 옛 Pod가 새 토큰을 검증하지 못해 401이 반복된다.

## 작업 내용

- `apps/bff/Dockerfile`, `apps/web/Dockerfile`(Bun 기반 멀티 스테이지, 비루트 사용자).
- `deploy/k8s/` Kustomize base + overlays(staging, production): Deployment(probe·preStop·terminationGracePeriod·자원·topologySpread),
  Service, Ingress(ALB 어노테이션, idle timeout), HPA, PodDisruptionBudget, 마이그레이션 Job(Argo CD PreSync 훅), ServiceAccount.
  비밀 값은 ExternalSecret(AWS Secrets Manager) 참조로만 둔다.
- `deploy/argocd/` Application 정의.
- `.github/workflows/images.yml` — main 푸시 때 ECR로 이미지를 빌드·푸시(OIDC 역할 가정)하고 overlay의 이미지 태그를 갱신한다.
- `docs/operations/deployment.md` — 배포 흐름, 필수 환경 변수, ALB 홉 수, Redis `noeviction`, JWT 2단계 회전, 연결 예산(T061).
- 실제 AWS 계정 값(계정 ID, 도메인, 인증서 ARN)은 자리표시자로 둔다.

## 완료 기준

- [ ] `docker build`가 두 이미지를 만든다
- [ ] `kubectl kustomize`가 overlay를 렌더한다
- [ ] 운영 문서에 전제·런북이 있다

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성.
