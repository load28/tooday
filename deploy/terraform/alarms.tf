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
      values   = [aws_cloudwatch_metric_alarm.audit_retention_overdue.arn]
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
