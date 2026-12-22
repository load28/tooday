# BFF 비밀 둘 — External Secrets가 쿠버네티스 Secret `bff-secrets`(앱)와 `bff-migrate-secrets`(마이그레이션 Job과 소유자 운영 명령)로 옮긴다(deploy/k8s/overlays/production).
# 앱의 비밀은 Terraform 상태와 계획에 남지 않는다. 소유자의 비밀번호(`bff-migrate`)는 상태에도 남으므로 상태 버킷은 암호화하고 접근을 제한한다.

ephemeral "random_password" "jwt" {
  length  = 64
  special = false
}

ephemeral "random_password" "email_hash" {
  length  = 64
  special = false
}

ephemeral "random_password" "app_db" {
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

# 네 값은 만들 때 한 번 쓴다. 키 회전(JWT 3단계 회전 등)은 콘솔·CLI로 값을 바꾼다 — 버전을 올리면 네 값이 모두 새로 바뀐다
resource "aws_secretsmanager_secret_version" "bff" {
  secret_id = aws_secretsmanager_secret.bff.id
  secret_string_wo = jsonencode({
    DATABASE_URL          = "postgres://tooday_app_1:${ephemeral.random_password.app_db.result}@${local.database_location}"
    REDIS_URL             = "rediss://:${ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string}@${aws_elasticache_replication_group.redis.primary_endpoint_address}:6379"
    BFF_JWT_SECRET        = ephemeral.random_password.jwt.result
    BFF_EMAIL_HASH_SECRET = ephemeral.random_password.email_hash.result
  })
  secret_string_wo_version = 1
}

resource "aws_secretsmanager_secret" "bff_migrate" {
  name                    = "tooday/${var.environment}/bff-migrate"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "bff_migrate" {
  secret_id = aws_secretsmanager_secret.bff_migrate.id
  secret_string_wo = jsonencode({
    DATABASE_URL = "postgres://${aws_db_instance.postgres.username}:${ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string}@${local.database_location}"
  })
  secret_string_wo_version = aws_db_instance.postgres.password_wo_version
}
