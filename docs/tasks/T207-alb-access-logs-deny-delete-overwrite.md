# T207 — ALB 액세스 로그를 보관 기간 안에는 지우거나 덮어쓸 수 없게 한다 (버킷 정책 거부)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

## 배경

T199가 ALB 액세스 로그를 S3 버킷(`deploy/terraform/alb-access-logs.tf`)에 남기고 92일 뒤 수명 규칙으로 지운다. 버킷 정책에는 두 문장만 있다.

- `AllowElbLogDelivery`: ELB 로그 전송 서비스 주체에게 `AWSLogs/<계정>/*` 아래 `s3:PutObject` 허용.
- `DenyInsecureTransport`: TLS 아닌 요청 거부.

삭제·덮어쓰기를 막는 문장이 없다. 계정 안의 IAM 주체가 `s3:DeleteObject`나 `s3:PutObject` 권한을 가지면 로그를 지우거나 같은 키로
덮어써 흔적을 없앨 수 있다. 객체 수준 호출은 기본 CloudTrail에 남지도 않는다. AWS "Amazon S3 CloudTrail events": "By default,
CloudTrail doesn't log data events. The CloudTrail **Event history** doesn't record data events."

- OWASP Logging Cheat Sheet(T199가 인용): "must not be destroyed before the duration of the required data retention period, and must
  not be kept beyond this time." 지금은 뒤 조건(넘겨 두지 않음)만 지킨다.
- 64회차 아키텍처 노트 "T207" 절이 설계다. 63회차 노트의 후보 2(버전 관리 + 이전 버전 만료)를 같은 목적의 이 형태로 바꿨다(아래 "기각한 대안").

## 작업 내용

`aws_iam_policy_document.alb_access_logs`에 거부 문장 둘을 더한다. 기존 두 문장, 수명 규칙(92일 만료), `force_destroy`(두지 않음)는 그대로다.

```hcl
  statement {
    sid       = "DenyObjectDeletion"
    effect    = "Deny"
    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]
    resources = ["${aws_s3_bucket.alb_access_logs.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
  }

  statement {
    sid       = "DenyWritesFromNonServicePrincipals"
    effect    = "Deny"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.alb_access_logs.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "BoolIfExists"
      variable = "aws:PrincipalIsAWSService"
      values   = ["false"]
    }
  }
```

### 1. `DenyObjectDeletion` — 모든 주체의 객체 삭제 거부

- 두 권한을 함께 거부한다. AWS "Required permissions for Amazon S3 API operations"의 `DeleteObject`·`DeleteObjects` 행: "Either
  `s3:DeleteObject` or `s3:DeleteObjectVersion`", "`s3:DeleteObject` – Required if you want to remove an object without specifying
  `versionId` in the request.", "`s3:DeleteObjectVersion` – Required if you want to remove a specific version of an object by specifying
  `versionId` in the request." 여러 객체 삭제(`DeleteObjects`)도 같은 두 권한으로 판정된다.
- 버전 관리가 없는 이 버킷에도 둘 다 필요하다. AWS API 문서 "DeleteObject": "If the `s3:DeleteObject` or `s3:DeleteObjectVersion`
  permissions are explicitly denied in your bucket policy, attempts to delete any unversioned objects result in a `403 Access Denied`
  error." 한쪽만 거부하는 형태보다 두 경로를 모두 닫는 쪽이 판정이 분명하다.
- 92일 만료는 막지 않는다. AWS "Troubleshooting Amazon S3 Lifecycle issues": "`Deny` statements in a bucket policy don't prevent the
  expiration of the objects defined in a lifecycle rule. Lifecycle actions (such as transitions or expirations) don't use the S3
  `DeleteObject` operation. Instead, S3 Lifecycle actions are performed by using internal S3 endpoints." → OWASP 두 조건(전에 지우지 않음,
  넘겨 두지 않음)을 함께 지킨다.
- 리소스는 `<버킷>/*`다. 로그 전용 버킷이라 버킷 전체가 로그다.

### 2. `DenyWritesFromNonServicePrincipals` — AWS 서비스 주체가 아닌 쓰기 거부

- 덮어쓰기와 새 객체 끼워 넣기를 함께 막는다. 같은 권한 표: `PutObject` "(Required) `s3:PutObject`", `CopyObject` 대상 "(Required)
  `s3:PutObject` — Required to put the copied object in the destination bucket.", `CreateMultipartUpload`·`UploadPart`·`UploadPartCopy`
  대상·`CompleteMultipartUpload` 모두 "(Required) `s3:PutObject`". 한 권한으로 모든 쓰기 경로가 판정된다.
- 조건 키. AWS "AWS global condition context keys" `aws:PrincipalIsAWSService`: "Use this key to check whether the call to your
  resource is being made directly by an AWS service principal. For example, AWS CloudTrail uses the service principal
  `cloudtrail.amazonaws.com` to write logs to your Amazon S3 bucket. The request context key is set to true when a service uses a service
  principal to perform a direct action on your resources. The context key is set to false if the service uses the credentials of an IAM
  principal to make a request on the principal's behalf." 같은 절 "Availability": "Anonymous requests do not include this key."
  → `BoolIfExists`라 키가 없는 익명 요청도 거부된다.
- ELB 쓰기에 새 의존이 생기지 않는다. T199가 지역 ELB 계정이 아니라 서비스 주체 `logdelivery.elasticloadbalancing.amazonaws.com`에만
  쓰기를 허용했으므로, ELB의 로그 쓰기(로그를 켤 때의 `ELBAccessLogTestFile` 포함)는 이미 서비스 주체 요청이다.
- `aws:PrincipalServiceName`(또는 `aws:PrincipalServiceNamesList`)으로 ELB만 집는 안은 쓰지 않는다.
  - AWS "Enable access logs" Step 2에 Deny 문장 안내가 따로 있다: "If you have a `Deny` statement to prevent access to service principals
    except those explicitly allowed, be sure to add `logdelivery.elasticloadbalancing.amazonaws.com` to the list of allowed service
    principals.", "we recommend that you use the `aws:PrincipalServiceName` or `aws:PrincipalServiceNamesList` condition key to explicitly
    allow service principals instead of using the `NotPrincipal` element." 이 안내는 서비스 주체까지 막는 Deny에서 허용할 서비스 주체를
    고르는 방법이다. T207의 Deny는 서비스 주체를 막지 않는다(`aws:PrincipalIsAWSService`가 true면 조건이 거짓). 그래서 허용 목록에 ELB를
    넣을 자리가 생기지 않는다.
  - 버킷 정책에서 Allow를 가진 서비스 주체는 ELB 하나라 서비스 이름으로 좁혀도 실효 차이가 없다.
  - IAM "AWS global condition context keys"의 서비스 주체 쓰기 예시는 `aws:PrincipalIsAWSService`다.

### 공식 예시와 대조

AWS "AWS global condition context keys" `aws:PrincipalIsAWSService`의 S3 버킷 정책 예시(`ExpectedNetworkServicePrincipal`)와 비교한다.

| 항목 | 공식 예시 | T207 `DenyWritesFromNonServicePrincipals` |
| --- | --- | --- |
| 효과 | `Deny` | `Deny` |
| 주체 | `*` | `*` |
| 행동 | `s3:PutObject` | `s3:PutObject` |
| 리소스 | `arn:aws:s3:::amzn-s3-demo-bucket1/AWSLogs/AccountNumber/*` | `<버킷>/*` |
| 조건 | `StringNotEqualsIfExists aws:SourceVpc vpc-111bbb22` AND `BoolIfExists aws:PrincipalIsAWSService false` | `BoolIfExists aws:PrincipalIsAWSService false` |

- 리소스: 예시는 로그 경로만, T207은 버킷 전체다. 로그 전용 버킷이라 로그 경로 밖에 쓸 이유가 없고, 경로 밖 쓰기도 막아야 끼워 넣기를 막는다.
- 조건: 예시는 두 조건이 AND로 묶여 "VPC 밖이고 서비스 주체도 아니면 거부"다. T207은 VPC 조건을 빼 "서비스 주체가 아니면 거부"로 범위를 넓힌다.
  사람이 이 버킷에 쓸 경로가 없어야 이 PR의 목적(덮어쓰기 방지)이 성립하기 때문이다.

`DenyObjectDeletion`은 공식 예시가 따로 없다. 거부 문장의 형식은 기존 `DenyInsecureTransport`(같은 파일)와 같다.

### 기각한 대안

- **버전 관리 + 이전 버전 만료**(63회차 후보 2): 이전 버전 일수는 이전 버전이 된 때부터 센다. AWS "Examples of S3 Lifecycle
  configurations": "The `NoncurrentVersionExpiration` action ... removes noncurrent objects 30 days after they become noncurrent. Thus,
  in this example, all object versions are permanently removed 90 days after object creation." 정상 로그도 만료일(N일)에 이전 버전이
  되어 M일 더 남는다. 조작된 원본을 보관 기간 끝까지 지키려면 M ≥ N이라 모든 로그가 최대 184일 남는다. 정상 로그와 조작 흔적은 구조가
  같아(삭제 표시 + 이전 버전 1개) 수명 규칙으로 나눌 수 없다 → OWASP 뒤 조건(넘겨 두지 않음)과 충돌한다.
- **Object Lock**: 63회차 노트 "미룬 후보" 그대로. ELB 로그 전달이 Object Lock 업로드 요구를 만족하는지 근거가 없고, 켜면 끌 수 없다.
- **MFA Delete**: 버전 관리가 전제다(위 보관 충돌과 같음). AWS "Configuring MFA delete": "Amazon S3 stores the MFA delete configuration
  in the same *versioning* subresource that stores the bucket's versioning status.", "only the bucket owner (root account) can enable MFA
  delete.", "you cannot enable `MFA Delete` using the AWS Management Console. You must use the AWS Command Line Interface (AWS CLI) or the API."
- **수명 규칙·버킷 정책 변경까지 거부**: Terraform이 이 버킷을 관리할 수 없게 된다.

### 한계

- 버킷 정책이나 수명 규칙을 바꿀 권한이 있는 주체(Terraform 실행 주체, 관리자, 루트)는 거부 문장을 지우거나 만료 일수를 줄여 로그를
  일찍 지울 수 있다. 위에 인용한 대로 거부는 수명 규칙의 만료를 막지 않기 때문이다. 그 변경은 CloudTrail 관리 이벤트로 남는다. AWS "Amazon S3 CloudTrail events": "By default, CloudTrail logs S3 bucket-level API calls that
  were made in the last 90 days, but not log requests made to objects. Bucket-level calls include events such as `CreateBucket`,
  `DeleteBucket`, `PutBucketLifecycle`, `PutBucketPolicy`, and so on." AWS "Working with CloudTrail event history": "The event history
  provides a viewable, searchable, downloadable, and immutable record of the past 90 days of management events in an AWS Region."
  기본 이력은 90일이라 92일 보관보다 짧다. 더 길게 남기려면 trail이나 event data store가 필요하다(같은 문서). 완전한 위변조 방지는
  Object Lock(미룬 후보)이다.
- ELB 서비스 주체 자신의 쓰기는 막지 않는다. ELB는 파일마다 새 이름으로 쓴다. AWS "Access logs for your Application Load Balancer"의
  파일 이름은 `..._end-time_ip-address_random-string.log.gz`이고 random-string은 "A system-generated random string."이다.
- 정책 JSON을 이 PR에서 테스트로 고정하지 못한다. `aws_iam_policy_document`를 렌더링하는 `terraform test`는 다음 회차 후보 1(mock
  provider)이 들여올 기반이다. mock provider는 계산 속성(`json`)을 가짜 값으로 채우므로 그 PR에서 방식을 설계한다. 그 PR의 첫 대상에
  이 버킷 정책 네 문장과 수명 규칙(92일)을 넣는다.
- 버킷을 지울 때는 순서가 하나 늘었다: 로그 끄기 → 거부 두 문장을 지우는 `apply` → 비우기 → 버킷 삭제(`docs/operations/deployment.md`).

## 완료 기준

- [x] `alb-access-logs.tf` 정책에 `DenyObjectDeletion`·`DenyWritesFromNonServicePrincipals` 추가, 기존 두 문장·수명 규칙 그대로
- [x] CI Terraform job(fmt·tflint·init -lockfile=readonly·validate) 통과
- [x] `docs/operations/deployment.md` "ALB 액세스 로그" 절(버킷, 버킷을 지울 때, 한계) 갱신

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-18: 아키텍처 설계(64회차 PR 2). 개발이 근거를 확인하고 동의했다. 두 가지를 더했다: `DeleteObjectVersion` 근거로 DeleteObject API
  문서의 "explicitly denied ... unversioned objects" 문장, 공식 예시의 `aws:SourceVpc` AND 조건을 뺀 차이를 대조 표에 적는다. 아키텍처 이견 없음.
- 2026-12-18: 구현. Terraform 1.10.5(CI와 같은 sha256)로 `terraform fmt -check -recursive` 통과. 이 환경은 registry.terraform.io에
  닿지 않아 init·validate·tflint는 CI 결과로 확인한다.
- 2026-12-18: PR #219 첫 커밋 CI 모두 초록(run 50268273006: Terraform fmt·tflint·init -lockfile=readonly·validate, Tests, Typecheck, 감사, gitleaks).
- 2026-12-18: 아키텍처 대조 반영(문서 범위만, 코드 그대로). 한계에 수명 규칙 변경 권한(만료 일수를 줄이면 거부와 상관없이 일찍 지워짐)을 더하고,
  deployment.md 버킷 항목에 "버킷 정책과 수명 규칙이 그대로인 동안" 조건, 한계 줄에 CloudTrail 기본 이력 90일을 적었다. MFA Delete 근거를
  S3 "Configuring MFA delete" 원문 인용으로 바꿨다.
- 2026-12-18: 리뷰 R1 반영(문서만). `aws:PrincipalServiceName`을 쓰지 않은 이유에 ELB "Enable access logs" Step 2의 Deny 안내를 인용하고,
  그 안내는 서비스 주체를 막는 Deny에 대한 것이라 T207과 다르다는 점을 적었다. 결론은 그대로다.
