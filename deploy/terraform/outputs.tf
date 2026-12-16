# production overlay·CI 변수에 넣을 값(docs/operations/deployment.md)

output "region" {
  value = var.region
}

output "account_id" {
  value = data.aws_caller_identity.current.account_id
}

output "cluster_name" {
  value = module.eks.cluster_name
}

output "vpc_cidr" {
  description = "production overlay의 <VPC_CIDR>"
  value       = var.vpc_cidr
}

output "ecr_repositories" {
  value = { for name, repo in aws_ecr_repository.app : name => repo.repository_url }
}

output "github_image_push_role_arn" {
  description = "GitHub 저장소 변수 AWS_IMAGE_PUSH_ROLE_ARN"
  value       = aws_iam_role.github_image_push.arn
}

output "bff_secret_name" {
  value = aws_secretsmanager_secret.bff.name
}

output "web_origin" {
  value = var.web_origin
}

output "alb_access_log_bucket" {
  description = "production overlay의 <ALB_ACCESS_LOG_BUCKET>"
  value       = aws_s3_bucket.alb_access_logs.bucket
}

data "aws_caller_identity" "current" {}
