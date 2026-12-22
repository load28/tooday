locals {
  container_log_collector = {
    namespace       = "kube-system"
    service_account = "fluent-bit-collector"
  }
}

resource "aws_cloudwatch_log_group" "containers" {
  name                        = "/${local.name}/containers"
  log_group_class             = "STANDARD"
  retention_in_days           = var.container_log_retention_days
  deletion_protection_enabled = true
}

data "aws_iam_policy_document" "container_logs_write" {
  statement {
    sid       = "WriteContainerLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.containers.arn}:*"]
  }
}
