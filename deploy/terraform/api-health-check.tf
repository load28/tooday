locals {
  route53_metrics_region = "us-east-1"
}

resource "aws_route53_health_check" "api" {
  fqdn              = var.api_host
  port              = 443
  type              = "HTTPS_STR_MATCH"
  resource_path     = "/health"
  search_string     = "{\"status\":\"ok\"}"
  request_interval  = 30
  failure_threshold = 3
  enable_sni        = true
  regions           = ["ap-northeast-1", "ap-southeast-1", "us-west-2"]

  tags = {
    Name = "${local.name}-api"
  }
}

resource "aws_sns_topic" "api_health_alerts" {
  region = local.route53_metrics_region
  name   = "${local.name}-api-health-alerts"
}

data "aws_iam_policy_document" "api_health_alerts_publish" {
  statement {
    sid       = "PublishAlarms"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.api_health_alerts.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_metric_alarm.api_unreachable.arn]
    }
  }
}

resource "aws_sns_topic_policy" "api_health_alerts" {
  region = local.route53_metrics_region
  arn    = aws_sns_topic.api_health_alerts.arn
  policy = data.aws_iam_policy_document.api_health_alerts_publish.json
}

resource "aws_sns_topic_subscription" "api_health_alerts_email" {
  for_each = var.operations_alert_emails

  region    = local.route53_metrics_region
  topic_arn = aws_sns_topic.api_health_alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_metric_alarm" "api_unreachable" {
  region            = local.route53_metrics_region
  alarm_name        = "${local.name}-api-unreachable"
  alarm_description = "Route 53 점검이 3분 내내 https://${var.api_host}/health를 건강하지 않다고 봤거나 그 지표가 없었다. docs/security/incident-response.md의 'API 밖 점검 경보'를 따른다."

  namespace   = "AWS/Route53"
  metric_name = "HealthCheckStatus"
  dimensions = {
    HealthCheckId = aws_route53_health_check.api.id
  }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"

  alarm_actions = [aws_sns_topic.api_health_alerts.arn]
  ok_actions    = [aws_sns_topic.api_health_alerts.arn]
}
