variables {
  web_origin              = "https://app.example.com"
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
  target = aws_db_instance.postgres
  values = {
    address = "db.example.com"
  }
}

override_resource {
  target = random_password.db
  values = {
    result = "owner-password-from-test"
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

run "apply_stops_after_the_redis_token_is_written" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.redis_auth]
  }
}

run "next_apply_stops_after_redis_is_created" {
  command = apply

  plan_options {
    target = [aws_elasticache_replication_group.redis]
  }
}

run "last_apply_writes_the_secrets" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }
}

run "new_version_rotates_the_redis_token" {
  command = apply

  variables {
    redis_auth_token_version = 2
  }

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }
}
