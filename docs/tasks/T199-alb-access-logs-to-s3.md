# T199 — 막힌 요청의 이유를 볼 수 있게 ALB 액세스 로그를 S3에 남긴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

T196부터 ALB는 `routing.http.desync_mitigation_mode=strictest`로 RFC 7230을 지키지 않는 요청을 막는다. 지표
`DesyncMitigationMode_NonCompliant_Request_Count`로는 막은 수만 보이고, 왜 막았는지는 볼 곳이 없다.

- AWS "Access logs for your Application Load Balancer": "Access logs is an optional feature of Elastic Load Balancing that is
  disabled by default." 필드 29 `classification_reason`: "If the request does not comply with RFC 7230, this is one of the
  classification codes described in Classification reasons." 막은 이유는 액세스 로그에만 남는다.
- `deploy/k8s/overlays/production/ingress.yaml`의 `load-balancer-attributes`에는 `access_logs.*`가 없어 지금 ALB는 로그를 남기지 않는다.
- 60회차 아키텍처가 59회차 마무리 추천 2를 우선순위 2(다른 판단의 기반)로 골랐다.

## 작업 내용

- `deploy/terraform/alb-access-logs.tf`(새): 로그 전용 S3 버킷과 설정.
  - `aws_s3_bucket` `${local.name}-alb-access-logs-${계정}` — 버킷 이름은 전역 유일이어야 해서 계정 번호를 붙인다.
  - `aws_s3_bucket_public_access_block` 네 항목 모두 true. AWS S3 보안 모범 사례: "Unless you explicitly require anyone on the
    internet to be able to read or write to your S3 bucket, make sure that your S3 bucket is not public. Use S3 Block Public Access."
  - `aws_s3_bucket_server_side_encryption_configuration` `AES256`(SSE-S3). AWS "Enable access logs": "The only server-side
    encryption option that's supported is Amazon S3-managed keys (SSE-S3)." 기본 암호화가 나중에 KMS로 바뀌면 로그가 끊기므로 명시한다.
  - `aws_s3_bucket_lifecycle_configuration` 만료 `var.alb_access_log_retention_days`일, 빈 `filter {}`. provider 문서: filter가
    없으면 "the lifecycle rule applies to all objects in the bucket. This has the same effect as setting an empty filter element",
    "we recommend users specify filter". 모든 객체가 대상이라는 뜻을 보이게 빈 filter를 적는다.
  - `aws_s3_bucket_policy`(`aws_iam_policy_document`, `registry.tf` 선례):
    1. `logdelivery.elasticloadbalancing.amazonaws.com`에 `s3:PutObject`, 리소스 `<버킷>/AWSLogs/<계정>/*`. AWS "Enable access logs"의
       첫 정책과 같다. 지역 ELB 계정 정책은 "This legacy policy is still supported, but we recommend that you replace it with the
       newer policy above"라 쓰지 않는다.
    2. `aws:SecureTransport=false`인 모든 요청 거부. AWS S3 보안 모범 사례: "We recommend allowing only encrypted connections over
       HTTPS (TLS) by using the aws:SecureTransport condition in your Amazon S3 bucket policies."
  - prefix는 쓰지 않는다. 전용 버킷이라 나눌 필요가 없고, ingress와 정책에 같은 문자열을 맞춰 둘 자리가 생기지 않는다.
- `variables.tf` `alb_access_log_retention_days`: 기본 92, 92 이상 정수만 허용.
  - 하한: 통신비밀보호법 제2조제11호 마목의 자료(인터넷 로그기록자료), 같은 법 시행령 제41조제2항제2호의 3개월 이상.
    시행령 원문: "2. 법 제2조제11호마목 및 사목에 따른 통신사실확인자료 : 3개월"([시행 2026.10.02.]). tooday가 이 의무 대상인지는
    판단하지 않았다 — 웹 접속 기록 보관의 국내 기준을 하한으로 따른 선택이다.
  - 92: S3 수명 규칙은 객체 생성 뒤 N일을 세고 "Amazon S3 rounds the transition or expiration date of an object to midnight UTC
    the next day." 연속한 3개월의 최장 길이가 92일(31+31+30)이라 92일이면 어떤 3개월보다 짧지 않다.
  - 상한을 두지 않고 기본을 하한에 맞춘다: OWASP Logging Cheat Sheet "must not be destroyed before the duration of the required
    data retention period, and must not be kept beyond this time."
  - 정수: provider 문서 expiration `days` "The value must be a non-zero positive integer." 소비자가 거부하는 값은 변수 검사도 거부한다.
- `outputs.tf` `alb_access_log_bucket`: production overlay `<ALB_ACCESS_LOG_BUCKET>`에 넣을 값.
- `ingress.yaml`: `load-balancer-attributes` 값 끝에 `access_logs.s3.enabled=true,access_logs.s3.bucket=<ALB_ACCESS_LOG_BUCKET>`.
- `scripts/ci/check-alb-request-validation.ts`: 규칙을 이름으로 둘로 나눈다.
  - `required`(정확한 키=값)에 `access_logs.s3.enabled=true` 추가. 이 검사가 지키는 요청 검증의 결과(막힌 이유)를 보는 곳이라 같은 목적이다.
  - `requiredNonEmpty`(값이 비어 있으면 안 되는 키) 새 목록에 `access_logs.s3.bucket`. ELB API `LoadBalancerAttribute`: "This
    attribute is required if access logs are enabled." 컨트롤러가 ELB로 보냈을 때 거부될 입력은 검사도 거부한다(59회차 교훈).
    값은 앞뒤 공백을 뗀 뒤 보므로 `bucket=`·`bucket=   `은 실패, 자리표시자 `<ALB_ACCESS_LOG_BUCKET>`은 통과한다. 버킷 이름 형식은
    보지 않는다(자리표시자를 채우는 값이라 실제 이름은 저장소에 없다).
  - 기존 형식 검사(키 줄 하나, `=` 없음·빈 키·중복 키 실패)는 그대로다.
- `docs/operations/deployment.md`: 자리표시자 목록, 필수 운영 설정 표, "ALB 세 속성" 문장(enabled는 정확한 값, bucket은 값만),
  "ALB 액세스 로그" 절(적용 순서, 버킷, 보관, 담기는 것, 한계), 경보 권장 줄에 막은 이유 확인처.

적용 순서와 실패 영향:

- ELB는 로그를 켤 때 `ELBAccessLogTestFile`을 써서 권한을 확인하고, AWS 문서가 적은 access denied 원인은 정책이 권한을 주지 않는 것과
  SSE-S3가 아닌 암호화다. API `ModifyLoadBalancerAttributes`: "If any of the specified attributes can't be modified as requested, the
  call fails." 그래서 Terraform이 버킷·정책을 만들기 전에 Argo CD가 ingress를 동기화하면 이 주석의 다른 속성 변경도 같이 반영되지 않는다.
  deployment.md에 Terraform을 먼저 적용하라고 적었다. 프로덕션은 아직 첫 배포 전이고, 첫 배포 절차는 이미 Terraform(2단계)이 Argo(6단계)보다 앞이다.

로그에 남는 것(deployment.md에도 적음):

- 클라이언트 IP·포트, 요청 줄, User-Agent, 응답 코드, 분류. AWS 문서는 요청 줄에 "The load balancer preserves the URL sent by the
  client, as is"라 적으므로 GET URL의 tRPC query 입력(웹은 `httpLink` — `apps/web/src/app/trpc.ts`)도 담긴다고 보고 다룬다.
  필드 목록(36개)에 쿠키·요청 본문 필드는 없다.
- "Elastic Load Balancing logs requests on a best-effort basis. We recommend that you use access logs to understand the nature of the
  requests, not as a complete accounting of all requests." 모든 요청의 기록이 아니다.

기각한 대안:

- 버전 관리·Object Lock으로 위변조 탐지: 목적이 하나 더 생긴다. 다음 후보(아키텍처 노트 "다음 후보" 4).
- 검사가 bucket 값을 `required`에 넣어 정확한 값으로 비교: 저장소에는 자리표시자만 있어 실제 값을 알 수 없다. 값 있음만 보는 규칙을 따로 둔다.
- prefix 사용: 위 이유.

## 완료 기준

- [x] Terraform: `terraform fmt -check -recursive` 통과. 새 리소스 인자는 provider v6 문서와 대조하고, 아래 격리 검증 통과
- [x] 검사: main(59179bb) ingress에서 실패, 이 변경에서 통과
- [x] 입력 변이가 기대대로 끝나고, 검사를 절반만 고친 변이가 각각 입력 변이 하나 이상에서 틀린다
- [x] biome, tsc(strict, @types/bun) 통과
- [ ] 머지 뒤: `terraform apply` 뒤 버킷에 `ELBAccessLogTestFile`, Argo 동기화 뒤 `aws elbv2 describe-load-balancer-attributes`에
  `access_logs.s3.enabled=true`, 첫 로그 파일 위치 `AWSLogs/<계정>/elasticloadbalancing/<리전>/...`

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 버킷 Terraform, ingress 속성, 검사 규칙, deployment.md. 로컬 Bun 1.4.5.
  - `terraform validate`(전체 구성): 이 환경의 프록시가 `registry.terraform.io`를 막아 `terraform init`이 모듈(vpc·eks)을 받지 못해
    돌리지 못했다(실측: "failed to request discovery document ... Forbidden"). CI에도 Terraform 검사 단계는 없다.
  - 대신 격리 검증: `releases.hashicorp.com`에서 terraform 1.10.5와 hashicorp/aws 6.75.0을 받아 파일 시스템 미러로 두고,
    `alb-access-logs.tf`·새 변수·출력에 `local.name`·`aws_caller_identity`만 둔 구성으로
    - `terraform validate` 통과.
    - `terraform test`(mock_provider) 4건 통과: 기본 만료 92일과 버킷 이름 `tooday-production-alb-access-logs-<계정>`, 120 허용,
      91 거부, 92.5 거부.
    - 정책 문서를 실제 provider로 렌더링해 AWS "Enable access logs" 첫 정책(Principal Service, `s3:PutObject`,
      `<버킷>/AWSLogs/<계정>/*`)과 SecureTransport 거부 문장이 나오는 것을 확인했다.
  - `terraform fmt -check -recursive deploy/terraform` 통과.
  - 검사: main ingress exit 1(`access_logs.s3.enabled=true가 있어야 한다(지금: 없음)`, `access_logs.s3.bucket가 비어 있지 않은
    값으로 있어야 한다(지금: 없음)`), 이 변경 exit 0.
  - 입력 변이(모두 기대대로): enabled 쌍 삭제, `enabled=false`, bucket 쌍 삭제, `bucket=`, `bucket=   `, 두 쌍 모두 삭제,
    `enabled=false` 중복 추가, `strictest→defensive` → 실패. 자리표시자, 실제 버킷 이름 → 통과.
  - 검사 변이: `required`에서 enabled 제거 → enabled 쌍 삭제·`enabled=false`를 통과시킴. `requiredNonEmpty` 비움 → bucket 쌍 삭제·
    `bucket=`·`bucket=   `을 통과시킴. 값 대신 키 존재만 검사 → `bucket=`·`bucket=   `을 통과시킴.
- 2026-12-16: 아키텍처 대조(#211) 반영. 보관 하한의 법 조항 표기를 고쳤다 — 시행령 제41조제2항제2호에는 목이 없고 마목은 법 제2조제11호의
  목이다. 시행령 원문을 직접 확인해 이 문서와 deployment.md를 "통신비밀보호법 제2조제11호 마목의 자료(인터넷 로그기록자료), 같은 법
  시행령 제41조제2항제2호의 3개월 이상"으로 바꿨다. 코드 변경 없음, `bunx biome check .` 통과.
