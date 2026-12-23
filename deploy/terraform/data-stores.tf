# RDS PostgreSQL과 ElastiCache Redis — 노드(Pod) 보안 그룹에서만 닿는다.

resource "aws_security_group" "postgres" {
  name        = "${local.name}-postgres"
  description = "PostgreSQL from EKS nodes"
  vpc_id      = module.vpc.vpc_id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [module.eks.node_security_group_id]
  }
}

ephemeral "random_password" "db_owner" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "db_owner" {
  name                    = "tooday/${var.environment}/db-owner"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "db_owner" {
  secret_id                = aws_secretsmanager_secret.db_owner.id
  secret_string_wo         = ephemeral.random_password.db_owner.result
  secret_string_wo_version = var.db_owner_password_version
}

ephemeral "aws_secretsmanager_secret_version" "db_owner" {
  secret_id  = aws_secretsmanager_secret_version.db_owner.secret_id
  version_id = aws_secretsmanager_secret_version.db_owner.version_id
}

resource "aws_db_parameter_group" "postgres" {
  name   = "${local.name}-pg16"
  family = "postgres16"

  # 평문 연결을 거절한다 — BFF는 sslmode=verify-full로 붙는다(BFF_REQUIRE_TLS_BACKENDS)
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "aws_db_instance" "postgres" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = "16"
  instance_class = var.db_instance_class

  db_name             = "tooday"
  username            = "tooday"
  password_wo         = ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string
  password_wo_version = aws_secretsmanager_secret_version.db_owner.secret_string_wo_version

  allocated_storage     = 20
  max_allocated_storage = 200
  storage_type          = "gp3"
  storage_encrypted     = true

  multi_az               = var.db_multi_az
  db_subnet_group_name   = module.vpc.database_subnet_group_name
  vpc_security_group_ids = [aws_security_group.postgres.id]
  parameter_group_name   = aws_db_parameter_group.postgres.name

  backup_retention_period   = 7
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.name}-final"
  copy_tags_to_snapshot     = true
  apply_immediately         = false

  performance_insights_enabled = true
}

resource "aws_security_group" "redis" {
  name        = "${local.name}-redis"
  description = "Redis from EKS nodes"
  vpc_id      = module.vpc.vpc_id

  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [module.eks.node_security_group_id]
  }
}

resource "aws_elasticache_subnet_group" "redis" {
  name       = local.name
  subnet_ids = module.vpc.private_subnets
}

# 세션·리프레시 토큰이 TTL 키라 기본 축출 정책(volatile-lru)이면 메모리 압박에 밀려나 사용자가 로그아웃된다.
# noeviction은 메모리가 차면 쓰기를 거절한다 — 메모리 경보로 대응한다(docs/operations/deployment.md).
resource "aws_elasticache_parameter_group" "redis" {
  name   = "${local.name}-redis7"
  family = "redis7"

  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }
}

ephemeral "random_password" "redis" {
  length  = 32
  special = false
}

resource "aws_secretsmanager_secret" "redis_auth" {
  name                    = "tooday/${var.environment}/redis-auth"
  recovery_window_in_days = 7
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

# 클러스터 모드 비활성(단일 샤드) — BFF의 Lua 스크립트가 한 번에 여러 키를 다룬다(T063)
resource "aws_elasticache_replication_group" "redis" {
  replication_group_id = local.name
  description          = "TooDay sessions, rate limits, sync pub/sub"
  engine               = "redis"
  engine_version       = "7.1"
  node_type            = var.redis_node_type
  num_cache_clusters   = 2
  port                 = 6379

  automatic_failover_enabled = true
  multi_az_enabled           = true

  subnet_group_name    = aws_elasticache_subnet_group.redis.name
  security_group_ids   = [aws_security_group.redis.id]
  parameter_group_name = aws_elasticache_parameter_group.redis.name

  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token_wo              = ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string
  auth_token_wo_version      = aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version

  snapshot_retention_limit = 3
}
