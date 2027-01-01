variables {
  web_origin              = "https://app.example.com"
  api_host                = "api.example.com"
  operations_alert_emails = ["first@example.com", "second@example.com"]
}

provider "aws" {
  region                      = "ap-northeast-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

override_resource {
  target = aws_route53_health_check.api
  values = {
    id = "abcdef01-2345-6789-abcd-ef0123456789"
  }
}

override_resource {
  target = aws_sns_topic.api_health_alerts
  values = {
    arn = "arn:aws:sns:us-east-1:111122223333:tooday-production-api-health-alerts"
  }
}

override_resource {
  target = aws_cloudwatch_metric_alarm.api_unreachable
  values = {
    arn = "arn:aws:cloudwatch:us-east-1:111122223333:alarm:tooday-production-api-unreachable"
  }
}

override_resource {
  target = aws_sns_topic_policy.api_health_alerts
}

override_resource {
  target = aws_sns_topic_subscription.api_health_alerts_email
}

run "outside_check_reaches_the_operators" {
  command = apply

  plan_options {
    target = [aws_sns_topic_policy.api_health_alerts, aws_sns_topic_subscription.api_health_alerts_email]
  }

  assert {
    condition = {
      fqdn              = aws_route53_health_check.api.fqdn
      port              = aws_route53_health_check.api.port
      type              = aws_route53_health_check.api.type
      resource_path     = aws_route53_health_check.api.resource_path
      search_string     = aws_route53_health_check.api.search_string
      request_interval  = aws_route53_health_check.api.request_interval
      failure_threshold = aws_route53_health_check.api.failure_threshold
      enable_sni        = aws_route53_health_check.api.enable_sni
      regions           = toset(aws_route53_health_check.api.regions)
      tags              = aws_route53_health_check.api.tags
      } == {
      fqdn              = "api.example.com"
      port              = 443
      type              = "HTTPS_STR_MATCH"
      resource_path     = "/health"
      search_string     = "{\"status\":\"ok\"}"
      request_interval  = 30
      failure_threshold = 3
      enable_sni        = true
      regions           = toset(["ap-northeast-1", "ap-southeast-1", "us-west-2"])
      tags              = tomap({ Name = "tooday-production-api" })
    }
    error_message = "점검이 https://<api_host>/health의 {\"status\":\"ok\"}를 세 리전에서 30초마다 보지 않는다."
  }

  assert {
    condition = merge(
      {
        topic        = aws_sns_topic.api_health_alerts.region
        topic_policy = aws_sns_topic_policy.api_health_alerts.region
        alarm        = aws_cloudwatch_metric_alarm.api_unreachable.region
      },
      { for key, subscription in aws_sns_topic_subscription.api_health_alerts_email : key => subscription.region },
      ) == {
      topic                = "us-east-1"
      topic_policy         = "us-east-1"
      alarm                = "us-east-1"
      "first@example.com"  = "us-east-1"
      "second@example.com" = "us-east-1"
    }
    error_message = "Route 53 지표는 us-east-1에만 있다. 경보, 토픽, 토픽 정책, 구독이 모두 us-east-1에 있어야 한다."
  }

  assert {
    condition = {
      alarm_name          = aws_cloudwatch_metric_alarm.api_unreachable.alarm_name
      namespace           = aws_cloudwatch_metric_alarm.api_unreachable.namespace
      metric_name         = aws_cloudwatch_metric_alarm.api_unreachable.metric_name
      dimensions          = aws_cloudwatch_metric_alarm.api_unreachable.dimensions
      statistic           = aws_cloudwatch_metric_alarm.api_unreachable.statistic
      period              = aws_cloudwatch_metric_alarm.api_unreachable.period
      evaluation_periods  = aws_cloudwatch_metric_alarm.api_unreachable.evaluation_periods
      comparison_operator = aws_cloudwatch_metric_alarm.api_unreachable.comparison_operator
      threshold           = aws_cloudwatch_metric_alarm.api_unreachable.threshold
      treat_missing_data  = aws_cloudwatch_metric_alarm.api_unreachable.treat_missing_data
      actions_enabled     = aws_cloudwatch_metric_alarm.api_unreachable.actions_enabled != false
      alarm_actions       = aws_cloudwatch_metric_alarm.api_unreachable.alarm_actions
      ok_actions          = aws_cloudwatch_metric_alarm.api_unreachable.ok_actions
      } == {
      alarm_name          = "tooday-production-api-unreachable"
      namespace           = "AWS/Route53"
      metric_name         = "HealthCheckStatus"
      dimensions          = tomap({ HealthCheckId = "abcdef01-2345-6789-abcd-ef0123456789" })
      statistic           = "Minimum"
      period              = 60
      evaluation_periods  = 3
      comparison_operator = "LessThanThreshold"
      threshold           = 1
      treat_missing_data  = "breaching"
      actions_enabled     = true
      alarm_actions       = toset([aws_sns_topic.api_health_alerts.arn])
      ok_actions          = toset([aws_sns_topic.api_health_alerts.arn])
    }
    error_message = "경보의 조건이나 알릴 곳이 바뀌었다."
  }

  assert {
    condition = {
      topic      = aws_sns_topic_policy.api_health_alerts.arn
      statements = jsondecode(aws_sns_topic_policy.api_health_alerts.policy).Statement
      } == {
      topic = aws_sns_topic.api_health_alerts.arn
      statements = [{
        Sid       = "PublishAlarms"
        Effect    = "Allow"
        Principal = { Service = "cloudwatch.amazonaws.com" }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.api_health_alerts.arn
        Condition = { ArnEquals = { "aws:SourceArn" = aws_cloudwatch_metric_alarm.api_unreachable.arn } }
      }]
    }
    error_message = "토픽에는 이 경보만 보낼 수 있어야 한다: ${aws_sns_topic_policy.api_health_alerts.policy}"
  }

  assert {
    condition = {
      for key, subscription in aws_sns_topic_subscription.api_health_alerts_email :
      key => [subscription.topic_arn, subscription.protocol, subscription.endpoint]
      } == {
      "first@example.com"  = [aws_sns_topic.api_health_alerts.arn, "email", "first@example.com"]
      "second@example.com" = [aws_sns_topic.api_health_alerts.arn, "email", "second@example.com"]
    }
    error_message = "받을 메일 주소마다 구독이 하나씩 있어야 한다."
  }

  assert {
    condition = {
      for name, resource in merge(aws_sns_topic_subscription.api_health_alerts_email, {
        health_check = aws_route53_health_check.api
        topic        = aws_sns_topic.api_health_alerts
        topic_policy = aws_sns_topic_policy.api_health_alerts
        alarm        = aws_cloudwatch_metric_alarm.api_unreachable
      }) :
      name => toset([for attribute, value in resource : attribute if !contains(["null", "false", "\"\"", "[]", "{}"], jsonencode(value))])
      } == {
      "first@example.com"  = toset(["arn", "endpoint", "filter_policy_scope", "id", "owner_id", "protocol", "region", "topic_arn"])
      "second@example.com" = toset(["arn", "endpoint", "filter_policy_scope", "id", "owner_id", "protocol", "region", "topic_arn"])
      health_check = toset([
        "arn", "enable_sni", "failure_threshold", "fqdn", "id", "port", "regions", "request_interval", "resource_path", "search_string", "tags", "type",
      ])
      topic = toset([
        "arn", "beginning_archive_time", "fifo_throughput_scope", "id", "maximum_message_size", "name", "name_prefix", "owner",
        "policy", "region", "signature_version", "tracing_config",
      ])
      topic_policy = toset(["arn", "id", "owner", "policy", "region"])
      alarm = toset([
        "alarm_actions", "alarm_description", "alarm_name", "arn", "comparison_operator", "dimensions", "evaluate_low_sample_count_percentiles",
        "evaluation_periods", "id", "metric_name", "namespace", "ok_actions", "period", "region", "statistic", "threshold", "treat_missing_data",
      ])
    }
    error_message = "점검과 알림이 가는 길의 자원에 값이 있는 속성이 정해 둔 것과 다르다. 점검이나 알림이 막히지 않는 속성이면 이 목록에 적는다."
  }
}

run "host_name_with_digits_and_hyphens_is_accepted" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "tooday-api-2.example.co.kr"
  }
}

run "label_of_63_characters_is_accepted" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.example.com"
  }
}

run "host_with_scheme_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "https://api.example.com"
  }

  expect_failures = [var.api_host]
}

run "host_with_path_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "api.example.com/"
  }

  expect_failures = [var.api_host]
}

run "host_with_port_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "api.example.com:443"
  }

  expect_failures = [var.api_host]
}

run "host_in_upper_case_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "API.example.com"
  }

  expect_failures = [var.api_host]
}

run "host_with_trailing_dot_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "api.example.com."
  }

  expect_failures = [var.api_host]
}

run "single_label_host_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "localhost"
  }

  expect_failures = [var.api_host]
}

run "empty_host_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = ""
  }

  expect_failures = [var.api_host]
}

run "label_starting_with_hyphen_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "-api.example.com"
  }

  expect_failures = [var.api_host]
}

run "label_ending_with_hyphen_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "api-.example.com"
  }

  expect_failures = [var.api_host]
}

run "label_of_64_characters_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.example.com"
  }

  expect_failures = [var.api_host]
}

run "last_label_starting_with_digit_is_rejected" {
  command = plan

  plan_options {
    target = [aws_route53_health_check.api]
  }

  variables {
    api_host = "api.example.123"
  }

  expect_failures = [var.api_host]
}
