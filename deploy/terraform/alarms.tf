resource "aws_sns_topic" "operations_alerts" {
  name = "${local.name}-operations-alerts"
}

data "aws_iam_policy_document" "operations_alerts_publish" {
  statement {
    sid       = "PublishAlarms"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.operations_alerts.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values = [
        aws_cloudwatch_metric_alarm.audit_retention_overdue.arn,
        aws_cloudwatch_metric_alarm.bff_not_ready.arn,
      ]
    }
  }
}

resource "aws_sns_topic_policy" "operations_alerts" {
  arn    = aws_sns_topic.operations_alerts.arn
  policy = data.aws_iam_policy_document.operations_alerts_publish.json
}

resource "aws_sns_topic_subscription" "operations_alerts_email" {
  for_each = var.operations_alert_emails

  topic_arn = aws_sns_topic.operations_alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_log_metric_filter" "audit_retention_finished" {
  name           = "audit-retention-finished"
  log_group_name = aws_cloudwatch_log_group.containers.name
  pattern        = "{ $.message = \"audit_events_pruned\" }"

  metric_transformation {
    name          = "AuditRetentionFinished"
    namespace     = local.name
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "audit_retention_overdue" {
  alarm_name        = "${local.name}-audit-retention-overdue"
  alarm_description = "감사 기록 정리가 사흘(UTC 날짜) 동안 한 번도 끝나지 않았다. docs/security/incident-response.md의 '감사 기록 정리 경보'를 따른다."

  namespace           = local.name
  metric_name         = aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].name
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"

  evaluation_window {
    wall_clock_window {
      timezone = "UTC"
    }
  }

  alarm_actions = [aws_sns_topic.operations_alerts.arn]
  ok_actions    = [aws_sns_topic.operations_alerts.arn]

  warm_up_configuration {
    warm_up_period_duration_in_minutes              = 2880
    only_start_evaluating_after_warm_up_period_ends = true
  }
}

resource "aws_cloudwatch_log_metric_filter" "bff_ready" {
  name           = "bff-ready"
  log_group_name = aws_cloudwatch_log_group.containers.name
  pattern        = "{ ($.message = \"request\") && ($.path = \"/ready\") && ($.status = 200) }"

  metric_transformation {
    name          = "BffReady"
    namespace     = local.name
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "bff_not_ready" {
  alarm_name        = "${local.name}-bff-not-ready"
  alarm_description = "BFF의 모든 Pod가 5분 동안 준비 점검에 한 번도 200으로 답하지 않았거나 그 로그가 모이지 않았다. docs/security/incident-response.md의 'BFF 준비 경보'를 따른다."

  namespace           = local.name
  metric_name         = aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].name
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 5
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"

  evaluation_window {
    wall_clock_window {
      timezone = "UTC"
    }
  }

  alarm_actions = [aws_sns_topic.operations_alerts.arn]
  ok_actions    = [aws_sns_topic.operations_alerts.arn]
}
