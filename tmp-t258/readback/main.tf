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

variable "owner_version" {
  type    = number
  default = 1
}

resource "aws_secretsmanager_secret" "bff_migrate" {
  name = "tooday/production/bff-migrate"
}
ephemeral "random_password" "db_owner" {
  length  = 32
  special = false
}
resource "aws_secretsmanager_secret" "db_owner" {
  name = "tooday/production/db-owner"
}
resource "aws_secretsmanager_secret_version" "db_owner" {
  secret_id                = aws_secretsmanager_secret.db_owner.id
  secret_string_wo         = ephemeral.random_password.db_owner.result
  secret_string_wo_version = var.owner_version
}
ephemeral "aws_secretsmanager_secret_version" "db_owner" {
  secret_id  = aws_secretsmanager_secret_version.db_owner.secret_id
  version_id = aws_secretsmanager_secret_version.db_owner.version_id
}
resource "aws_secretsmanager_secret_version" "bff_migrate" {
  secret_id                = aws_secretsmanager_secret.bff_migrate.id
  secret_string_wo         = jsonencode({ DATABASE_URL = "postgres://tooday:${ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string}@${aws_db_instance.postgres.address}/tooday" })
  secret_string_wo_version = aws_db_instance.postgres.password_wo_version
}
resource "aws_db_instance" "postgres" {
  identifier                   = "tooday"
  engine                       = "postgres"
  engine_version               = "16"
  instance_class               = "db.t4g.medium"
  db_name                      = "tooday"
  username                     = "tooday"
  allocated_storage            = 20
  max_allocated_storage        = 200
  storage_type                 = "gp3"
  storage_encrypted            = true
  multi_az                     = true
  db_subnet_group_name         = "tooday"
  vpc_security_group_ids       = ["sg-0123456789abcdef0"]
  parameter_group_name         = "tooday-pg16"
  backup_retention_period      = 7
  deletion_protection          = true
  skip_final_snapshot          = false
  final_snapshot_identifier    = "tooday-final"
  copy_tags_to_snapshot        = true
  apply_immediately            = false
  performance_insights_enabled = true
  password_wo = ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string
  password_wo_version = aws_secretsmanager_secret_version.db_owner.secret_string_wo_version
}
