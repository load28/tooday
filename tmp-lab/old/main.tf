terraform {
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
variable "number" {
  type    = number
  default = 1
}
resource "aws_secretsmanager_secret" "bff_migrate" {
  name = "tooday/production/bff-migrate"
}
resource "random_password" "db" {
  length  = 32
  special = false
}
resource "aws_db_instance" "postgres" {
  identifier           = "tooday-production"
  engine               = "postgres"
  engine_version       = "16"
  instance_class       = "db.t4g.medium"
  db_name              = "tooday"
  username             = "tooday"
  password             = random_password.db.result
  allocated_storage    = 20
  storage_type         = "gp3"
  parameter_group_name = "tooday-production-pg16"
  skip_final_snapshot  = true
  apply_immediately    = false
}
resource "aws_secretsmanager_secret_version" "bff_migrate" {
  secret_id     = aws_secretsmanager_secret.bff_migrate.id
  secret_string = jsonencode({ DATABASE_URL = "postgres://${aws_db_instance.postgres.username}:${random_password.db.result}@${aws_db_instance.postgres.address}:5432/tooday" })
}
