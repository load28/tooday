terraform {
  required_version = ">= 1.14"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "6.75.0" }
    random = { source = "hashicorp/random", version = "3.9.1" }
  }
}

provider "aws" {
  region                      = "ap-northeast-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

variable "rds_works" {
  type    = bool
  default = true
}

resource "terraform_data" "postgres" {
  input = "db.example.com"
  provisioner "local-exec" {
    command = var.rds_works ? "true" : "echo RDS create failed; false"
  }
}

resource "aws_secretsmanager_secret" "bff" {
  name = "tooday/production/bff"
}


ephemeral "random_password" "jwt" {
  length  = 64
  special = false
}

ephemeral "random_password" "app_db" {
  length  = 32
  special = false
}

ephemeral "random_password" "redis" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "redis_auth" {
  name = "tooday/production/redis-auth"
}

resource "aws_secretsmanager_secret_version" "redis_auth" {
  secret_id                = aws_secretsmanager_secret.redis_auth.id
  secret_string_wo         = ephemeral.random_password.redis.result
  secret_string_wo_version = var.redis_auth_token_version
}

ephemeral "aws_secretsmanager_secret_version" "redis_auth" {
  secret_id  = aws_secretsmanager_secret_version.redis_auth.secret_id
  version_id = aws_secretsmanager_secret_version.redis_auth.version_id
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = "tooday"
  description                = "x"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = "cache.t4g.small"
  num_cache_clusters         = 2
  port                       = 6379
  automatic_failover_enabled = true
  multi_az_enabled           = true
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token_wo = ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string
  auth_token_wo_version = aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version
  snapshot_retention_limit = 3
}

resource "aws_secretsmanager_secret_version" "bff" {
  secret_id = aws_secretsmanager_secret.bff.id
  secret_string_wo = jsonencode({
    DATABASE_URL   = "postgres://tooday_app_1:${ephemeral.random_password.app_db.result}@${terraform_data.postgres.output}/tooday"
    REDIS_URL      = "rediss://:${ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string}@${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
    BFF_JWT_SECRET = ephemeral.random_password.jwt.result
  })
  secret_string_wo_version = 1
}

variable "redis_auth_token_version" {
  type    = number
  default = 1
}
