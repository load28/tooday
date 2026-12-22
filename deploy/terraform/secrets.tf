# BFF 비밀 둘 — External Secrets가 쿠버네티스 Secret `bff-secrets`(앱)와 `bff-migrate-secrets`(마이그레이션 Job)로 옮긴다(deploy/k8s/overlays/production).
# 값은 Terraform 상태에도 남는다 — 상태 버킷은 암호화하고 접근을 제한한다.

resource "random_password" "jwt" {
  length  = 64
  special = false
}

resource "random_password" "email_hash" {
  length  = 64
  special = false
}

resource "random_password" "app_db" {
  length  = 32
  special = false
}

locals {
  database_location = "${aws_db_instance.postgres.address}:5432/${aws_db_instance.postgres.db_name}?sslmode=verify-full"
}

resource "aws_secretsmanager_secret" "bff" {
  name                    = "tooday/${var.environment}/bff"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "bff" {
  secret_id = aws_secretsmanager_secret.bff.id
  secret_string = jsonencode({
    DATABASE_URL          = "postgres://tooday_app_1:${random_password.app_db.result}@${local.database_location}"
    REDIS_URL             = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
    BFF_JWT_SECRET        = random_password.jwt.result
    BFF_EMAIL_HASH_SECRET = random_password.email_hash.result
  })

  # 키 회전(JWT 2단계 회전 등)은 콘솔·CLI로 값을 바꾼다 — Terraform이 되돌리지 않게 한다
  lifecycle {
    ignore_changes = [secret_string]
  }
}

resource "aws_secretsmanager_secret" "bff_migrate" {
  name                    = "tooday/${var.environment}/bff-migrate"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "bff_migrate" {
  secret_id = aws_secretsmanager_secret.bff_migrate.id
  secret_string = jsonencode({
    DATABASE_URL = "postgres://${aws_db_instance.postgres.username}:${random_password.db.result}@${local.database_location}"
  })
}
