variables {
  web_origin              = "https://app.example.com"
  api_host                = "api.example.com"
  operations_alert_emails = ["operator@example.com"]
}

provider "aws" {
  region                      = "ap-northeast-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

mock_provider "helm" {}

override_data {
  target = data.aws_availability_zones.available
  values = {
    names = ["ap-northeast-2a", "ap-northeast-2b", "ap-northeast-2c"]
  }
}

override_module {
  target = module.vpc
  outputs = {
    vpc_id                     = "vpc-0123456789abcdef0"
    private_subnets            = ["subnet-0", "subnet-1", "subnet-2"]
    database_subnet_group_name = "tooday-production"
  }
}

override_module {
  target = module.eks
  outputs = {
    node_security_group_id = "sg-0123456789abcdef0"
  }
}

override_resource {
  target = aws_security_group.postgres
}

override_resource {
  target = aws_security_group.redis
}

override_resource {
  target = aws_db_parameter_group.postgres
}

override_resource {
  target = aws_elasticache_parameter_group.redis
}

override_resource {
  target = aws_elasticache_subnet_group.redis
}

run "apply_stops_after_the_generated_values_are_written" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.redis_auth, aws_secretsmanager_secret_version.db_owner]
  }
}

run "next_apply_stops_after_the_data_stores_are_created" {
  command = apply

  plan_options {
    target = [aws_elasticache_replication_group.redis, aws_db_instance.postgres]
  }
}

run "last_apply_writes_the_secrets" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }
}

run "new_versions_rotate_the_redis_token_and_the_owner_password" {
  command = apply

  variables {
    redis_auth_token_version  = 2
    db_owner_password_version = 3
  }

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }

  assert {
    condition = alltrue([
      aws_elasticache_replication_group.redis.auth_token_wo_version == 2,
      aws_secretsmanager_secret_version.db_owner.secret_string_wo_version == 3,
      aws_db_instance.postgres.password_wo_version == 3,
      aws_secretsmanager_secret_version.bff_migrate.secret_string_wo_version == 3,
    ])
    error_message = "Redis 토큰과 소유자 비밀번호는 각자의 번호를 따라야 한다."
  }
}

run "one_apply_writes_every_secret" {
  command   = apply
  state_key = "one_apply"

  variables {
    environment = "staging"
  }

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }

  override_resource {
    target = aws_db_instance.postgres
    values = {
      address = "db.example.com"
    }
  }

  override_resource {
    target = aws_elasticache_replication_group.redis
    values = {
      primary_endpoint_address = "redis.example.com"
    }
  }
}
