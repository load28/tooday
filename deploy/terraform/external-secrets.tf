locals {
  external_secrets = {
    namespace       = "external-secrets"
    service_account = "external-secrets"
  }
}

data "aws_iam_policy_document" "external_secrets_trust" {
  statement {
    actions = ["sts:AssumeRole", "sts:TagSession"]

    principals {
      type        = "Service"
      identifiers = ["pods.eks.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "external_secrets_read" {
  statement {
    sid       = "ReadBffSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.bff.arn, aws_secretsmanager_secret.bff_migrate.arn]
  }
}

resource "aws_iam_role" "external_secrets" {
  name               = "${local.name}-external-secrets"
  assume_role_policy = data.aws_iam_policy_document.external_secrets_trust.json
}

resource "aws_iam_role_policy" "external_secrets_read" {
  name   = "read-bff-secrets"
  role   = aws_iam_role.external_secrets.name
  policy = data.aws_iam_policy_document.external_secrets_read.json
}

resource "aws_eks_pod_identity_association" "external_secrets" {
  cluster_name    = module.eks.cluster_name
  namespace       = local.external_secrets.namespace
  service_account = local.external_secrets.service_account
  role_arn        = aws_iam_role.external_secrets.arn
}
