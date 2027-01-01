TF = 'deploy/terraform/api-health-check.tf'
VAR = 'deploy/terraform/variables.tf'
RX = '"^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$"'
TF_MUTS = [
    ('V1 regex simplified (no label edge/length rule)', VAR, RX, '"^([a-z0-9-]+\\\\.)+[a-z][a-z0-9-]*$"'),
    ('V2 label length unbounded', VAR, RX, '"^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\\\.)+[a-z]([a-z0-9-]*[a-z0-9])?$"'),
    ('V3 leading hyphen allowed', VAR, RX, '"^([a-z0-9-]([a-z0-9-]{0,61}[a-z0-9])?\\\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$"'),
    ('V4 numeric last label allowed', VAR, RX, '"^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\\\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$"'),
    ('A1 datapoints_to_alarm 1', TF, '  treat_missing_data  = "breaching"\n', '  treat_missing_data  = "breaching"\n  datapoints_to_alarm = 1\n'),
    ('A2 insufficient_data_actions', TF, '  alarm_actions = [', '  insufficient_data_actions = [aws_sns_topic.api_health_alerts.arn]\n  alarm_actions = ['),
    ('H1 enable_sni false', TF, '  failure_threshold = 3\n', '  failure_threshold = 3\n  enable_sni        = false\n'),
    ('H2 regions us-west-2 -> us-east-1', TF, '"us-west-2"]', '"us-east-1"]'),
    ('S1 protocol email-json', TF, 'protocol  = "email"', 'protocol  = "email-json"'),
    ('S2 policy principal events', TF, '"cloudwatch.amazonaws.com"', '"events.amazonaws.com"'),
    ('S3 policy resources *', TF, 'resources = [aws_sns_topic.api_health_alerts.arn]', 'resources = ["*"]'),
]
