TF = 'deploy/terraform/api-health-check.tf'
VAR = 'deploy/terraform/variables.tf'
APP = 'apps/bff/src/app.ts'
CONDITION = """    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_metric_alarm.api_unreachable.arn]
    }
"""
TF_MUTS = [
    ('1 alarm without region', TF, '  region            = local.route53_metrics_region\n  alarm_name', '  alarm_name'),
    ('2 topic without region', TF, '  region = local.route53_metrics_region\n  name   =', '  name   ='),
    ('2b topic policy only without region', TF, '  region = local.route53_metrics_region\n  arn    =', '  arn    ='),
    ('2c subscription without region', TF, '  region    = local.route53_metrics_region\n  topic_arn', '  topic_arn'),
    ('2d region local is us-west-2', TF, 'route53_metrics_region = "us-east-1"', 'route53_metrics_region = "us-west-2"'),
    ('3 type HTTPS', TF, '"HTTPS_STR_MATCH"', '"HTTPS"'),
    ('4 resource_path /ready', TF, '"/health"', '"/ready"'),
    ('5 treat_missing notBreaching', TF, '"breaching"', '"notBreaching"'),
    ('6a dimensions removed', TF, '  dimensions = {\n    HealthCheckId = aws_route53_health_check.api.id\n  }\n', ''),
    ('6b dimension other id', TF, 'HealthCheckId = aws_route53_health_check.api.id', 'HealthCheckId = "other"'),
    ('7 failure_threshold 1', TF, 'failure_threshold = 3', 'failure_threshold = 1'),
    ('8 ok_actions removed', TF, '  ok_actions    = [aws_sns_topic.api_health_alerts.arn]\n', ''),
    ('9 policy condition removed', TF, CONDITION, ''),
    ('10 validation accepts https://', VAR, '"^([a-z0-9]', '"^(https://)?([a-z0-9]'),
    ('10b validation without end anchor', VAR, '[a-z0-9])?$"', '[a-z0-9])?"'),
    ('10c validation accepts upper case', VAR, 'var.api_host))', 'lower(var.api_host)))'),
    ('10d validation accepts trailing dot', VAR, '[a-z0-9])?$"', r'[a-z0-9])?\\.?$"'),
    ('10e validation accepts port', VAR, '[a-z0-9])?$"', '[a-z0-9])?(:[0-9]+)?$"'),
    ('10f validation accepts single label', VAR, r'[a-z0-9])?\\.)+', r'[a-z0-9])?\\.)*'),
    ('10g validation rejects hyphen', VAR, '"^([a-z0-9]([a-z0-9-]{0,61}', '"^([a-z0-9]([a-z0-9]{0,61}'),
    ('11 search string spaced', TF, r'"{\"status\":\"ok\"}"', r'"{\"status\": \"ok\"}"'),
    ('12 invert_healthcheck', TF, '  failure_threshold = 3\n', '  failure_threshold = 3\n  invert_healthcheck = true\n'),
    ('13 disabled', TF, '  failure_threshold = 3\n', '  failure_threshold = 3\n  disabled = true\n'),
    ('14 two regions only', TF, '"ap-southeast-1", ', ''),
    ('15 request_interval 10', TF, 'request_interval  = 30', 'request_interval  = 10'),
    ('16 port 80', TF, 'port              = 443', 'port              = 80'),
    ('17 statistic Average', TF, '"Minimum"', '"Average"'),
    ('18 evaluation_periods 1', TF, 'evaluation_periods  = 3', 'evaluation_periods  = 1'),
    ('19 alarm to old topic', TF, '  alarm_actions = [aws_sns_topic.api_health_alerts.arn]', '  alarm_actions = [aws_sns_topic.operations_alerts.arn]'),
    ('20 actions disabled', TF, '  ok_actions    =', '  actions_enabled = false\n  ok_actions    ='),
    ('21 fqdn fixed', TF, 'fqdn              = var.api_host', 'fqdn              = "api.example.org"'),
    ('22 metric HealthCheckPercentageHealthy', TF, '"HealthCheckStatus"', '"HealthCheckPercentageHealthy"'),
    ('23 threshold 0', TF, 'threshold           = 1', 'threshold           = 0'),
    ('24 measure_latency', TF, '  failure_threshold = 3\n', '  failure_threshold = 3\n  measure_latency = true\n'),
]
BFF_MUTS = [
    ('B1 resource_path /ready', TF, '"/health"', '"/ready"'),
    ('B2 search string spaced', TF, r'"{\"status\":\"ok\"}"', r'"{\"status\": \"ok\"}"'),
    ('B3 body with extra field', APP, "c.json({ status: 'ok' })", "c.json({ status: 'ok', uptime: 1 })"),
    ('B4 body reformatted as text', APP, "c.json({ status: 'ok' })", "c.body('{ \"status\": \"ok\" }', 200, { 'Content-Type': 'application/json' })"),
    ('B5 health returns 204', APP, "c.json({ status: 'ok' })", "c.body(null, 204)"),
    ('B6 search string past 5120 bytes', APP, "c.json({ status: 'ok' })", "c.body(' '.repeat(5120) + '{\"status\":\"ok\"}', 200, { 'Content-Type': 'application/json' })"),
    ('B7 resource_path line missing', TF, '  resource_path     = "/health"\n', ''),
    ('B8 search_string renamed', TF, '  search_string     =', '  search_text       ='),
    ('B9 search_string empty', TF, r'"{\"status\":\"ok\"}"', '""'),
]

R = r'"^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$"'
TF_MUTS += [
    ('R1a regex reduced', VAR, R, r'"^([a-z0-9-]+\\.)+[a-z][a-z0-9-]*$"'),
    ('R1b label length unlimited', VAR, R, R.replace('{0,61}', '*')),
    ('R1c leading hyphen allowed', VAR, '"^([a-z0-9]([', '"^([a-z0-9-](['),
    ('R1d last label may start with digit', VAR, '+[a-z]([a-z0-9-]', '+[a-z0-9]([a-z0-9-]'),
    ('R1e trailing hyphen allowed', VAR, R, R.replace('[a-z0-9])?\\\\.)+', '[a-z0-9-])?\\\\.)+')),
    ('S1a enable_sni false', TF, 'enable_sni        = true', 'enable_sni        = false'),
    ('S1b enable_sni removed', TF, '  enable_sni        = true\n', ''),
]
