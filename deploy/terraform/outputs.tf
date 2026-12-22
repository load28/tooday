# production overlay·CI 변수에 넣을 값(docs/operations/deployment.md)

output "region" {
  description = "aws eks update-kubeconfig의 --region, production overlay의 <REGION>, GitHub 저장소 변수 AWS_REGION"
  value       = var.region
}

output "account_id" {
  description = "production overlay의 <ACCOUNT_ID>, GitHub 저장소 변수 AWS_ACCOUNT_ID"
  value       = data.aws_caller_identity.current.account_id
}

output "cluster_name" {
  description = "aws eks update-kubeconfig의 --name"
  value       = module.eks.cluster_name
}

output "vpc_cidr" {
  description = "production overlay의 <VPC_CIDR>"
  value       = var.vpc_cidr
}

output "ecr_repositories" {
  description = "이미지 이름별 ECR 저장소 URL"
  value       = { for name, repo in aws_ecr_repository.app : name => repo.repository_url }
}

output "github_image_push_role_arn" {
  description = "GitHub 저장소 변수 AWS_IMAGE_PUSH_ROLE_ARN"
  value       = aws_iam_role.github_image_push.arn
}

output "bff_secret_name" {
  description = "BFF 비밀을 담은 Secrets Manager 이름. environment가 production이면 production ExternalSecret의 extract key와 같다"
  value       = aws_secretsmanager_secret.bff.name
}

output "bff_migrate_secret_name" {
  description = "마이그레이션 Job의 비밀을 담은 Secrets Manager 이름. environment가 production이면 production ExternalSecret의 extract key와 같다"
  value       = aws_secretsmanager_secret.bff_migrate.name
}

output "web_origin" {
  description = "입력 변수 web_origin 그대로(참고용)"
  value       = var.web_origin
}

output "alb_access_log_bucket" {
  description = "production overlay의 <ALB_ACCESS_LOG_BUCKET>"
  value       = aws_s3_bucket.alb_access_logs.bucket
}

output "container_log_group" {
  description = "컨테이너 로그가 모이는 CloudWatch Logs 로그 그룹 이름(docs/security/incident-response.md 4절의 조회에 쓴다)"
  value       = aws_cloudwatch_log_group.containers.name
}

data "aws_caller_identity" "current" {}
