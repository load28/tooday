# T069 — AWS 인프라 Terraform (EKS·RDS·ElastiCache·ECR·ALB·Argo CD)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

AWS에 배포할 인프라 정의가 없다. EKS 클러스터, RDS PostgreSQL, ElastiCache Redis, ECR, ALB 컨트롤러, Argo CD, 비밀 관리(Secrets Manager + External Secrets)가 필요하다.

## 작업 내용

- `deploy/terraform`: VPC(3 AZ, NAT 3, DB 서브넷), EKS(관리형 노드 그룹, VPC CNI NetworkPolicy, Pod Identity),
  RDS PostgreSQL 16(암호화, `rds.force_ssl`, Multi-AZ 변수, 삭제 보호), ElastiCache Redis 7(클러스터 모드 비활성, TLS·AUTH,
  `noeviction`, 자동 장애 조치), ECR 2개(불변 태그, 스캔, 수명 정책), GitHub OIDC 이미지 푸시 역할(main만),
  Secrets Manager `tooday/<env>/bff`(DB·Redis URL, JWT·이메일 해시 시크릿 생성), Helm 애드온(AWS Load Balancer Controller,
  External Secrets, metrics-server, Argo CD).
- 상태는 S3 백엔드(`backend.hcl.example`), 변수는 `terraform.tfvars.example`. 실제 `apply`는 하지 않는다.
- 비밀 값은 Terraform 상태에도 남는다 — 상태 버킷 암호화·접근 제한을 문서화했다. 값 회전은 콘솔·CLI로 하고 Terraform은 `ignore_changes`.

## 완료 기준

- [x] `terraform validate` 통과
- [x] 운영 문서에 apply 순서와 비용 주의가 있다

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
- 2026-12-05: Terraform 작성. 검증: `hashicorp/terraform:1.13`으로 `init -backend=false` + `validate` 성공, `fmt -check` 통과.
  `plan`/`apply`는 AWS 자격 증명·비용이 필요해 하지 않았다.
