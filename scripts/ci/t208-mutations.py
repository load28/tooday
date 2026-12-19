import os
import subprocess
import sys

F = 'alb-access-logs.tf'
M = 'variables.tf'

DELETE_WRITE_DENY = '''  statement {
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
'''

muts = [
    ('P1a 거부 행동 DeleteObjectVersion 빼기', F, '["s3:DeleteObject", "s3:DeleteObjectVersion"]', '["s3:DeleteObject"]'),
    ('P1b 거부 행동 DeleteObject 빼기', F, '["s3:DeleteObject", "s3:DeleteObjectVersion"]', '["s3:DeleteObjectVersion"]'),
    ('P2 BoolIfExists→Bool', F, '"BoolIfExists"', '"Bool"'),
    ('P3 조건 값 false→true', F, 'variable = "aws:PrincipalIsAWSService"\n      values   = ["false"]', 'variable = "aws:PrincipalIsAWSService"\n      values   = ["true"]'),
    ('P4 리소스 좁히기', F, '    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]\n    resources = ["${aws_s3_bucket.alb_access_logs.arn}/*"]', '    actions   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]\n    resources = ["${aws_s3_bucket.alb_access_logs.arn}/AWSLogs/*"]'),
    ('P5a Deny→Allow(삭제 거부)', F, '    sid       = "DenyObjectDeletion"\n    effect    = "Deny"', '    sid       = "DenyObjectDeletion"\n    effect    = "Allow"'),
    ('P5b effect 줄 삭제(쓰기 거부, 기본 Allow)', F, '    sid       = "DenyWritesFromNonServicePrincipals"\n    effect    = "Deny"\n', '    sid       = "DenyWritesFromNonServicePrincipals"\n'),
    ('P6 SecureTransport 조건 삭제', F, '    condition {\n      test     = "Bool"\n      variable = "aws:SecureTransport"\n      values   = ["false"]\n    }\n', ''),
    ('P7 ELB 서비스 주체 바꾸기', F, 'logdelivery.elasticloadbalancing.amazonaws.com', 'elasticloadbalancing.amazonaws.com'),
    ('P8 정책 언어 버전 2008-10-17', F, 'data "aws_iam_policy_document" "alb_access_logs" {\n', 'data "aws_iam_policy_document" "alb_access_logs" {\n  version = "2008-10-17"\n'),
    ('P9 쓰기 거부 문장 통째로 삭제', F, DELETE_WRITE_DENY, ''),
    ('W1 버킷 정책이 다른 문서를 붙임', F, 'policy = data.aws_iam_policy_document.alb_access_logs.json', 'policy = jsonencode({ Version = "2012-10-17", Statement = [] })'),
    ('L1 만료 일수 90 고정', F, 'days = var.alb_access_log_retention_days', 'days = 90'),
    ('L2 규칙 Disabled', F, 'status = "Enabled"', 'status = "Disabled"'),
    ('L3 filter 접두사 AWSLogs/', F, '    filter {}', '    filter {\n      prefix = "AWSLogs/"\n    }'),
    ('L4 이전 버전 만료 추가', F, '    expiration {', '    noncurrent_version_expiration {\n      noncurrent_days = 30\n    }\n\n    expiration {'),
    ('L5 일수 대신 날짜 만료', F, 'days = var.alb_access_log_retention_days', 'date = "2030-01-01T00:00:00Z"'),
    ('L6 전환 추가', F, '    expiration {', '    transition {\n      days          = 30\n      storage_class = "GLACIER"\n    }\n\n    expiration {'),
    ('L7 미완료 업로드 중단 추가', F, '    expiration {', '    abort_incomplete_multipart_upload {\n      days_after_initiation = 7\n    }\n\n    expiration {'),
    ('L8 크기 필터', F, '    filter {}', '    filter {\n      object_size_greater_than = 1\n    }'),
    ('L9 규칙 id 바꾸기', F, 'id     = "expire-alb-access-logs"', 'id     = "expire"'),
    ('L10 사용 중단된 rule.prefix 추가', F, '    status = "Enabled"\n', '    status = "Enabled"\n    prefix = "AWSLogs/"\n'),
    ('V1 검증 하한 90', M, '>= 92 &&', '>= 90 &&'),
    ('V2 정수 검사 빼기', M, ' && floor(var.alb_access_log_retention_days) == var.alb_access_log_retention_days', ''),
    ('V3 기본값 100', M, 'default     = 92', 'default     = 100'),
]

survived = []
for name, f, a, b in muts:
    orig = open(f).read()
    assert orig.count(a) == 1, (name, orig.count(a))
    open(f, 'w').write(orig.replace(a, b))
    try:
        r = subprocess.run(['terraform', 'test', '-no-color'], capture_output=True, text=True, timeout=600)
    finally:
        open(f, 'w').write(orig)
    out = r.stdout + r.stderr
    runs = [l.strip() for l in out.splitlines() if l.strip().startswith('run "')]
    errors = sorted({l.strip() for l in out.splitlines() if l.strip().startswith('Error:')})
    verdict = 'KILLED' if r.returncode != 0 else 'SURVIVED'
    if r.returncode == 0:
        survived.append(name)
    print(f"::group::{name}: {verdict} (exit {r.returncode}, panic={'panic:' in out})")
    print('\n'.join(runs))
    print('\n'.join(errors))
    print('::endgroup::')
    print(f"{name}: {verdict} {[l for l in runs if 'fail' in l]}", flush=True)

subprocess.run(['git', 'diff', '--exit-code', '--', '.'], check=True)
print(f"survived: {survived}")
sys.exit(1 if survived else 0)
