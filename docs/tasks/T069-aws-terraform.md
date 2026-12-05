# T069 — AWS 인프라 Terraform (EKS·RDS·ElastiCache·ECR·ALB·Argo CD)

- 상태: 대기 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: -

## 배경

AWS에 배포할 인프라 정의가 없다. EKS 클러스터, RDS PostgreSQL, ElastiCache Redis, ECR, ALB 컨트롤러, Argo CD, 비밀 관리(Secrets Manager + External Secrets)가 필요하다.

## 작업 내용

- `deploy/terraform/`에 Terraform으로 VPC, EKS(관리형 노드 그룹), RDS PostgreSQL(Multi-AZ 선택), ElastiCache Redis(`noeviction`, TLS), ECR 2개,
  GitHub Actions OIDC 역할, AWS Load Balancer Controller·External Secrets·Argo CD Helm 설치를 정의한다.
- 환경별 값은 `terraform.tfvars.example`로 둔다. 계정 ID·도메인·인증서는 자리표시자.
- 실제 `apply`는 하지 않는다(비용·외부 상태 변경). `terraform validate`까지만 검증한다.

## 완료 기준

- [ ] `terraform validate` 통과
- [ ] 운영 문서에 apply 순서와 비용 주의가 있다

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
