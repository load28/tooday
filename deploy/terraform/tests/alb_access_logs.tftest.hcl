variables {
  web_origin              = "https://app.example.com"
  api_host                = "api.example.com"
  operations_alert_emails = ["operator@example.com"]
}

provider "aws" {
  region                      = "ap-northeast-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

override_data {
  target = data.aws_caller_identity.current
  values = {
    account_id = "111122223333"
  }
}

override_resource {
  target = aws_s3_bucket.alb_access_logs
  values = {
    arn = "arn:aws:s3:::tooday-production-alb-access-logs-111122223333"
    id  = "tooday-production-alb-access-logs-111122223333"
  }
}

override_resource {
  target = aws_s3_bucket_policy.alb_access_logs
}

run "bucket_policy_is_exactly_the_four_statements" {
  command = apply

  plan_options {
    target = [
      aws_s3_bucket_policy.alb_access_logs,
      data.aws_iam_policy_document.alb_access_logs,
    ]
  }

  assert {
    condition     = aws_s3_bucket_policy.alb_access_logs.bucket == "tooday-production-alb-access-logs-111122223333"
    error_message = "버킷 정책이 ALB 액세스 로그 버킷에 붙지 않는다: ${aws_s3_bucket_policy.alb_access_logs.bucket}"
  }

  assert {
    condition     = aws_s3_bucket_policy.alb_access_logs.policy == data.aws_iam_policy_document.alb_access_logs.json
    error_message = "버킷 정책이 aws_iam_policy_document.alb_access_logs가 아닌 문서를 붙인다."
  }

  assert {
    condition     = jsondecode(data.aws_iam_policy_document.alb_access_logs.json).Version == "2012-10-17"
    error_message = "정책 언어 버전이 2012-10-17이 아니다."
  }

  assert {
    condition = {
      for s in jsondecode(data.aws_iam_policy_document.alb_access_logs.json).Statement :
      s.Sid => merge(s, {
        Action   = toset(flatten([s.Action]))
        Resource = toset(flatten([s.Resource]))
      })
      } == {
      AllowElbLogDelivery = {
        Sid       = "AllowElbLogDelivery"
        Effect    = "Allow"
        Action    = toset(["s3:PutObject"])
        Resource  = toset(["arn:aws:s3:::tooday-production-alb-access-logs-111122223333/AWSLogs/111122223333/*"])
        Principal = { Service = "logdelivery.elasticloadbalancing.amazonaws.com" }
      }
      DenyInsecureTransport = {
        Sid    = "DenyInsecureTransport"
        Effect = "Deny"
        Action = toset(["s3:*"])
        Resource = toset([
          "arn:aws:s3:::tooday-production-alb-access-logs-111122223333",
          "arn:aws:s3:::tooday-production-alb-access-logs-111122223333/*",
        ])
        Principal = "*"
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      }
      DenyObjectDeletion = {
        Sid       = "DenyObjectDeletion"
        Effect    = "Deny"
        Action    = toset(["s3:DeleteObject", "s3:DeleteObjectVersion"])
        Resource  = toset(["arn:aws:s3:::tooday-production-alb-access-logs-111122223333/*"])
        Principal = "*"
      }
      DenyWritesFromNonServicePrincipals = {
        Sid       = "DenyWritesFromNonServicePrincipals"
        Effect    = "Deny"
        Action    = toset(["s3:PutObject"])
        Resource  = toset(["arn:aws:s3:::tooday-production-alb-access-logs-111122223333/*"])
        Principal = "*"
        Condition = { BoolIfExists = { "aws:PrincipalIsAWSService" = "false" } }
      }
    }
    error_message = "버킷 정책 문장이 바뀌었다: ${data.aws_iam_policy_document.alb_access_logs.json}"
  }
}

run "lifecycle_expires_every_object_after_92_days" {
  command = plan

  plan_options {
    target = [aws_s3_bucket_lifecycle_configuration.alb_access_logs]
  }

  assert {
    condition     = length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule) == 1
    error_message = "수명 규칙은 하나여야 한다."
  }

  assert {
    condition = (
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].id == "expire-alb-access-logs" &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].status == "Enabled" &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].prefix == ""
    )
    error_message = "수명 규칙의 id·상태·접두사가 바뀌었다."
  }

  assert {
    condition = (
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter) == 1 &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter[0].prefix == "" &&
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter[0].and) == 0 &&
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter[0].tag) == 0 &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter[0].object_size_greater_than == null &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].filter[0].object_size_less_than == null
    )
    error_message = "수명 규칙의 필터가 버킷 전체가 아니다."
  }

  assert {
    condition = (
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].expiration) == 1 &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].expiration[0].days == 92 &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].expiration[0].date == null &&
      aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].expiration[0].expired_object_delete_marker == false
    )
    error_message = "수명 규칙의 만료가 92일 뒤가 아니다."
  }

  assert {
    condition = (
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].transition) == 0 &&
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].noncurrent_version_expiration) == 0 &&
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].noncurrent_version_transition) == 0 &&
      length(aws_s3_bucket_lifecycle_configuration.alb_access_logs.rule[0].abort_incomplete_multipart_upload) == 0
    )
    error_message = "수명 규칙에 만료 말고 다른 동작이 생겼다."
  }
}

run "retention_below_92_days_is_rejected" {
  command = plan

  plan_options {
    target = [aws_s3_bucket_lifecycle_configuration.alb_access_logs]
  }

  variables {
    alb_access_log_retention_days = 91
  }

  expect_failures = [var.alb_access_log_retention_days]
}

run "retention_in_fractional_days_is_rejected" {
  command = plan

  plan_options {
    target = [aws_s3_bucket_lifecycle_configuration.alb_access_logs]
  }

  variables {
    alb_access_log_retention_days = 92.5
  }

  expect_failures = [var.alb_access_log_retention_days]
}
