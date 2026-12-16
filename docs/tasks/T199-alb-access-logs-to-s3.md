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
  - 항목 나누기를 컨트롤러와 같게 한다(리뷰 #211). 컨트롤러 `pkg/annotations/parser.go`(Go 모듈 프록시 main 커밋 `00935c006a2b`,
    T196과 같은 소스)의 `splitKeyValuePairs`를 `splitLikeController`로 그대로 옮겼다:
    - `\` 뒤 한 글자는 값에 그대로 넣는다("Escape sequence - add the escaped character literally").
    - 쉼표는 그 뒤 나머지에 `=`가 있을 때만 항목을 나눈다("Check if next part contains '=' (a new key-value pair)").
      나머지가 비어 있지 않은데 `=`가 없으면 지금 항목과 나머지를 두 항목으로 두고 멈춘다(나머지는 `=`가 없어 형식 오류).
      나머지가 비어 있으면(끝 쉼표) 쉼표를 지금 값에 붙인다("Empty after comma, add comma to current").
    - 각 항목은 `ParseStringMapAnnotation`처럼 첫 `=`에서 나눠 키·값의 앞뒤 공백을 뗀다.
  - 공백 떼기도 컨트롤러와 같게 한다(리뷰 #211 재확인). 컨트롤러는 Go `strings.TrimSpace`를 쓴다: "TrimSpace returns a slice
    (substring) of the string s, with all leading and trailing white space removed, as defined by Unicode." 그 판정은
    `unicode.IsSpace`다: "IsSpace reports whether the rune is a space character as defined by Unicode's White Space property"
    (Go 1.27.5 `src/strings/strings.go`, `src/unicode/graphic.go`). JS `trim()`은 ECMA-262 TrimString대로 "The definition of white space
    is the union of WhiteSpace and LineTerminator."라 U+FEFF를 떼고 U+0085는 남긴다. Go는 반대다. 그래서 `strictest` 뒤나 키 앞에
    U+FEFF가 붙은 값을 `trim()`을 쓰던 검사는 통과시키고, 컨트롤러는 그대로 ELB에 보낸다. 검사는 `trimSpaceLikeGo`로 Unicode
    White_Space 집합(`/\p{White_Space}/u`)을 앞뒤에서 뗀다.
  - 이전 검사(T196)는 `,`로만 나눠, 다른 항목 값에 `\,`를 넣어 필수 쌍을 숨긴 입력을 통과시켰다. 리뷰가 찾은 세 입력:
    `bucket=b\,routing.http.desync_mitigation_mode=strictest`(컨트롤러는 strictest를 bucket 값으로 읽음),
    `bucket=b\,access_logs.s3.enabled=true`(enabled가 빠짐), `bucket=\ `(이스케이프한 공백이 떼어져 bucket이 빈 값).
  - 검사가 컨트롤러보다 엄한 규칙 두 가지는 그대로 둔다: 같은 키 두 번(컨트롤러는 뒤 값으로 덮음), 끝 쉼표(컨트롤러는 쉼표를 마지막 값에
    붙여 AWS로 보냄). 끝 쉼표는 이제 나누기 결과에서 직접 판단한다 — `=` 없는 항목으로 잡던 이전 방식은 컨트롤러 규칙에서는 성립하지 않는다.
  - 기존 형식 검사(키 줄 하나, `=` 없음·빈 키 실패)는 그대로다.
  - JS 문자열은 UTF-16 단위, Go는 바이트 단위로 돌지만 결과는 모든 입력에서 같다. 나누는 기준 문자(`\`, `,`, `=`)가 모두 ASCII이고,
    `\` 뒤가 여러 바이트 글자면 Go는 첫 바이트를 넣고 나머지 바이트를 이어 붙여 같은 글자가 된다(리뷰가 한글·이모지로 확인, 변이 I19).
  - 한계: bucket 값은 비어 있지 않은지만 보고 S3 버킷 이름 규칙은 보지 않는다(값 끝의 홀로 남은 `\`처럼 컨트롤러가 그대로 보내는 값은
    AWS가 거부한다).
- `docs/operations/deployment.md`: 자리표시자 목록, 필수 운영 설정 표, "ALB 세 속성" 문장(enabled는 정확한 값, bucket은 값만),
  "ALB 액세스 로그" 절(적용 순서, 버킷, 보관, 담기는 것, 한계), 경보 권장 줄에 막은 이유 확인처.

적용 순서와 실패 영향:

- ELB는 로그를 켤 때 `ELBAccessLogTestFile`을 써서 권한을 확인하고, AWS 문서가 적은 access denied 원인은 정책이 권한을 주지 않는 것과
  SSE-S3가 아닌 암호화다. API `ModifyLoadBalancerAttributes`: "If any of the specified attributes can't be modified as requested, the
  call fails."
- 실패 범위(컨트롤러 소스, main `00935c006a2b`, 리뷰 #211 지적으로 넓힘):
  - `pkg/deploy/stack_deployer.go` `Deploy`는 synthesizer를 TargetGroup → LoadBalancer → Listener → ListenerRule →
    TargetGroupBinding 순으로 돌리고, 하나가 오류를 내면 그 자리에서 돌려준다(`if err != nil { return ... }`).
  - `pkg/deploy/elbv2/load_balancer_manager.go`의 `Create`·`Update`는 ALB를 만들거나 고친 뒤 `attributesReconciler.Reconcile`을 부르고
    오류를 그대로 돌려준다. 그래서 속성 적용이 실패하면 그 조정의 리스너·리스너 규칙·TargetGroupBinding도 반영되지 않는다.
  - 첫 생성이면 `CreateLoadBalancer`는 이미 끝난 뒤라 리스너 없는 ALB가 남아 트래픽을 받지 못한다.
- deployment.md에 Terraform을 먼저 적용하라고 적고 이 범위를 적었다. 프로덕션은 아직 첫 배포 전이고, 첫 배포 절차는 이미
  Terraform(2단계)이 Argo(6단계)보다 앞이다.
- 버킷을 지울 때: AWS "Enable access logs" "Be sure to disable access logs before you delete the bucket that you configured for access
  logs. Otherwise, if there is a new bucket with the same name and the required bucket policy but created in an AWS account that you
  don't own, Elastic Load Balancing could write the access logs for your load balancer to this new bucket." 주석에서 키를 지워도
  ALB 값은 남으므로(T196) `access_logs.s3.enabled=false`를 적어 동기화한 뒤 지운다. 이때 검사의 필수 쌍도 같은 변경에서 바꾼다.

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
- 2026-12-16: 리뷰(#211) 반영. 검사의 항목 나누기를 컨트롤러 `splitKeyValuePairs`와 같게 옮기고, 실패 범위·버킷 삭제 순서를 문서에 적었다.
  - 나란히 비교: 컨트롤러 `splitKeyValuePairs`와 `ParseStringMapAnnotation` 본문을 소스에서 그대로 떼어 Go 1.27.5로 빌드하고, 같은 값을
    두 쪽에 넣었다. 기대 판정은 컨트롤러 결과로 정한다(파싱 오류, 항목 키 중복, 끝 쉼표, 필수 값 불일치, bucket 빈 값이면 실패).
    리뷰 입력 3개 + 무작위 변형 1500개(시드 199) 중 실패 기대 1340, 통과 기대 163. 이 변경: 불일치 0. 이전 커밋 178f1f2의 검사:
    불일치 25(리뷰 입력 3개 모두 통과시킴, `<ALB_ACCESS_LOG_BUCKET>\,`처럼 이스케이프한 쉼표로 끝나는 값을 실패시킴 등).
  - 입력 변이 추가(모두 기대대로): 리뷰 입력 3개 → 실패, 끝 쉼표 → 실패, 이스케이프한 쉼표로 끝남 → 통과(컨트롤러가 쉼표를 bucket 값으로 받음).
  - 검사 변이 추가: 이스케이프 처리 제거 → 리뷰 입력 3개를 통과시키고 이스케이프한 쉼표로 끝나는 값을 실패시킴. 끝 쉼표 오류 제거 → 끝 쉼표를 통과시킴.
    기존 검사 변이 3개도 각각 입력 하나 이상에서 틀린다.
  - `bunx biome check .`, `tsc --strict --types bun` 통과.
- 2026-12-16: 리뷰(#211) 재확인 반영. 검사의 앞뒤 공백 떼기 여섯 곳을 `trim()`에서 Go `strings.TrimSpace`와 같은 집합(`trimSpaceLikeGo`)으로
  바꿨다.
  - 나란히 비교: 무작위 변형 재료에 U+FEFF, U+0085, U+00A0, U+3000, U+2028, U+200B, 한글, 이모지, `\` + 이모지를 더했다. 시드 199·11·23
    각 1503건에서 이 변경은 불일치 0, 0037d73의 검사(`trim()`)는 30·29·23건(U+FEFF가 붙은 필수 쌍을 통과시키고, U+0085가 붙은 값을
    실패시킴).
  - 입력 변이 추가(모두 기대대로): `strictest` 뒤 U+FEFF → 실패, enabled 키 앞 U+FEFF → 실패, `strictest` 뒤 U+0085 → 통과,
    `bucket=` U+0085만 → 실패, bucket 값에 한글·이모지·이스케이프 → 통과.
  - 검사 변이 추가: `trim()`으로 되돌림 → 위 U+FEFF·U+0085 입력 4개에서 틀린다.
  - `bunx biome check .`, `tsc --strict --types bun` 통과.
