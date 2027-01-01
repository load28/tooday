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

mock_provider "helm" {}

override_data {
  target = data.aws_availability_zones.available
  values = {
    names = ["ap-northeast-2a", "ap-northeast-2b", "ap-northeast-2c"]
  }
}

override_module {
  target = module.vpc
}

override_module {
  target = module.eks
}

override_resource {
  target = aws_cloudwatch_log_group.containers
}

override_resource {
  target = aws_cloudwatch_log_metric_filter.audit_retention_finished
}

override_resource {
  target = aws_cloudwatch_metric_alarm.audit_retention_overdue
  values = {
    arn = "arn:aws:cloudwatch:ap-northeast-2:111122223333:alarm:tooday-production-audit-retention-overdue"
  }
}

override_resource {
  target = aws_cloudwatch_log_metric_filter.bff_ready
}

override_resource {
  target = aws_cloudwatch_metric_alarm.bff_not_ready
  values = {
    arn = "arn:aws:cloudwatch:ap-northeast-2:111122223333:alarm:tooday-production-bff-not-ready"
  }
}

override_resource {
  target = aws_sns_topic.operations_alerts
  values = {
    arn = "arn:aws:sns:ap-northeast-2:111122223333:tooday-production-operations-alerts"
  }
}

override_resource {
  target = aws_sns_topic_policy.operations_alerts
}

override_resource {
  target = aws_sns_topic_subscription.operations_alerts_email
}

run "alarms_reach_the_operators" {
  command = apply

  plan_options {
    target = [aws_sns_topic_policy.operations_alerts, aws_sns_topic_subscription.operations_alerts_email]
  }

  assert {
    condition = {
      log_group_name = aws_cloudwatch_log_metric_filter.audit_retention_finished.log_group_name
      pattern        = aws_cloudwatch_log_metric_filter.audit_retention_finished.pattern
      value          = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].value
      default_value  = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].default_value
      without_unit   = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].unit == null
      } == {
      log_group_name = "/tooday-production/containers"
      pattern        = "{ $.message = \"audit_events_pruned\" }"
      value          = "1"
      default_value  = "0"
      without_unit   = true
    }
    error_message = "지표가 로그 그룹의 audit_events_pruned 줄을 세지 않는다."
  }

  assert {
    condition = {
      namespace           = aws_cloudwatch_metric_alarm.audit_retention_overdue.namespace
      metric_name         = aws_cloudwatch_metric_alarm.audit_retention_overdue.metric_name
      statistic           = aws_cloudwatch_metric_alarm.audit_retention_overdue.statistic
      period              = aws_cloudwatch_metric_alarm.audit_retention_overdue.period
      evaluation_periods  = aws_cloudwatch_metric_alarm.audit_retention_overdue.evaluation_periods
      comparison_operator = aws_cloudwatch_metric_alarm.audit_retention_overdue.comparison_operator
      threshold           = aws_cloudwatch_metric_alarm.audit_retention_overdue.threshold
      treat_missing_data  = aws_cloudwatch_metric_alarm.audit_retention_overdue.treat_missing_data
      evaluation_window   = aws_cloudwatch_metric_alarm.audit_retention_overdue.evaluation_window
      actions_enabled     = aws_cloudwatch_metric_alarm.audit_retention_overdue.actions_enabled != false
      alarm_actions       = aws_cloudwatch_metric_alarm.audit_retention_overdue.alarm_actions
      ok_actions          = aws_cloudwatch_metric_alarm.audit_retention_overdue.ok_actions
      warm_up             = aws_cloudwatch_metric_alarm.audit_retention_overdue.warm_up_configuration
      } == {
      namespace           = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].namespace
      metric_name         = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].name
      statistic           = "Sum"
      period              = 86400
      evaluation_periods  = 3
      comparison_operator = "LessThanThreshold"
      threshold           = 1
      treat_missing_data  = "breaching"
      evaluation_window   = tolist([{ wall_clock_window = tolist([{ timezone = "UTC" }]) }])
      actions_enabled     = true
      alarm_actions       = toset([aws_sns_topic.operations_alerts.arn])
      ok_actions          = toset([aws_sns_topic.operations_alerts.arn])
      warm_up = tolist([{
        only_start_evaluating_after_warm_up_period_ends = true
        warm_up_period_duration_in_minutes              = 2880
      }])
    }
    error_message = "경보의 조건이나 알릴 곳이 바뀌었다."
  }

  assert {
    condition = {
      log_group_name = aws_cloudwatch_log_metric_filter.bff_ready.log_group_name
      pattern        = aws_cloudwatch_log_metric_filter.bff_ready.pattern
      value          = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].value
      default_value  = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].default_value
      without_unit   = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].unit == null
      } == {
      log_group_name = "/tooday-production/containers"
      pattern        = "{ ($.message = \"request\") && ($.path = \"/ready\") && ($.status = 200) }"
      value          = "1"
      default_value  = "0"
      without_unit   = true
    }
    error_message = "지표가 로그 그룹의 /ready에 200으로 답한 줄을 세지 않는다."
  }

  assert {
    condition = {
      namespace           = aws_cloudwatch_metric_alarm.bff_not_ready.namespace
      metric_name         = aws_cloudwatch_metric_alarm.bff_not_ready.metric_name
      statistic           = aws_cloudwatch_metric_alarm.bff_not_ready.statistic
      period              = aws_cloudwatch_metric_alarm.bff_not_ready.period
      evaluation_periods  = aws_cloudwatch_metric_alarm.bff_not_ready.evaluation_periods
      comparison_operator = aws_cloudwatch_metric_alarm.bff_not_ready.comparison_operator
      threshold           = aws_cloudwatch_metric_alarm.bff_not_ready.threshold
      treat_missing_data  = aws_cloudwatch_metric_alarm.bff_not_ready.treat_missing_data
      evaluation_window   = aws_cloudwatch_metric_alarm.bff_not_ready.evaluation_window
      actions_enabled     = aws_cloudwatch_metric_alarm.bff_not_ready.actions_enabled != false
      alarm_actions       = aws_cloudwatch_metric_alarm.bff_not_ready.alarm_actions
      ok_actions          = aws_cloudwatch_metric_alarm.bff_not_ready.ok_actions
      warm_up_blocks      = length(aws_cloudwatch_metric_alarm.bff_not_ready.warm_up_configuration)
      } == {
      namespace           = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].namespace
      metric_name         = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].name
      statistic           = "Sum"
      period              = 60
      evaluation_periods  = 5
      comparison_operator = "LessThanThreshold"
      threshold           = 1
      treat_missing_data  = "breaching"
      evaluation_window   = tolist([{ wall_clock_window = tolist([{ timezone = "UTC" }]) }])
      actions_enabled     = true
      alarm_actions       = toset([aws_sns_topic.operations_alerts.arn])
      ok_actions          = toset([aws_sns_topic.operations_alerts.arn])
      warm_up_blocks      = 0
    }
    error_message = "BFF 준비 경보의 조건이나 알릴 곳이 바뀌었다."
  }

  assert {
    condition = {
      topic      = aws_sns_topic_policy.operations_alerts.arn
      statements = jsondecode(aws_sns_topic_policy.operations_alerts.policy).Statement
      } == {
      topic = aws_sns_topic.operations_alerts.arn
      statements = [{
        Sid       = "PublishAlarms"
        Effect    = "Allow"
        Principal = { Service = "cloudwatch.amazonaws.com" }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.operations_alerts.arn
        Condition = { ArnEquals = { "aws:SourceArn" = [
          aws_cloudwatch_metric_alarm.audit_retention_overdue.arn,
          aws_cloudwatch_metric_alarm.bff_not_ready.arn,
        ] } }
      }]
    }
    error_message = "알림 토픽에는 이 두 경보만 보낼 수 있어야 한다: ${aws_sns_topic_policy.operations_alerts.policy}"
  }

  assert {
    condition = {
      for key, subscription in aws_sns_topic_subscription.operations_alerts_email :
      key => [subscription.topic_arn, subscription.protocol, subscription.endpoint]
      } == {
      "first@example.com"  = [aws_sns_topic.operations_alerts.arn, "email", "first@example.com"]
      "second@example.com" = [aws_sns_topic.operations_alerts.arn, "email", "second@example.com"]
    }
    error_message = "받을 메일 주소마다 구독이 하나씩 있어야 한다."
  }

  assert {
    condition = {
      for name, resource in merge(aws_sns_topic_subscription.operations_alerts_email, {
        topic         = aws_sns_topic.operations_alerts
        topic_policy  = aws_sns_topic_policy.operations_alerts
        metric_filter = aws_cloudwatch_log_metric_filter.audit_retention_finished
        alarm         = aws_cloudwatch_metric_alarm.audit_retention_overdue
        ready_filter  = aws_cloudwatch_log_metric_filter.bff_ready
        ready_alarm   = aws_cloudwatch_metric_alarm.bff_not_ready
      }) :
      name => toset([for attribute, value in resource : attribute if !contains(["null", "false", "\"\"", "[]", "{}"], jsonencode(value))])
      } == {
      "first@example.com"  = toset(["arn", "endpoint", "filter_policy_scope", "id", "owner_id", "protocol", "region", "topic_arn"])
      "second@example.com" = toset(["arn", "endpoint", "filter_policy_scope", "id", "owner_id", "protocol", "region", "topic_arn"])
      topic = toset([
        "arn", "beginning_archive_time", "fifo_throughput_scope", "id", "maximum_message_size", "name", "name_prefix", "owner",
        "policy", "region", "signature_version", "tracing_config",
      ])
      topic_policy  = toset(["arn", "id", "owner", "policy", "region"])
      metric_filter = toset(["id", "log_group_name", "metric_transformation", "name", "pattern", "region"])
      alarm = toset([
        "alarm_actions", "alarm_description", "alarm_name", "arn", "comparison_operator", "evaluate_low_sample_count_percentiles",
        "evaluation_periods", "evaluation_window", "id", "metric_name", "namespace", "ok_actions", "period", "region", "statistic",
        "threshold", "treat_missing_data", "warm_up_configuration",
      ])
      ready_filter = toset(["id", "log_group_name", "metric_transformation", "name", "pattern", "region"])
      ready_alarm = toset([
        "alarm_actions", "alarm_description", "alarm_name", "arn", "comparison_operator", "evaluate_low_sample_count_percentiles",
        "evaluation_periods", "evaluation_window", "id", "metric_name", "namespace", "ok_actions", "period", "region", "statistic",
        "threshold", "treat_missing_data",
      ])
    }
    error_message = "알림이 가는 길의 자원에 값이 있는 속성이 정해 둔 것과 다르다. 알림이 막히지 않는 속성이면 이 목록에 적는다"
  }
}

run "someone_must_receive_the_alarm" {
  command = plan

  plan_options {
    target = [aws_sns_topic_subscription.operations_alerts_email]
  }

  variables {
    operations_alert_emails = []
  }

  expect_failures = [var.operations_alert_emails]
}
