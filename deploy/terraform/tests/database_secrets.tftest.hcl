variables {
  web_origin = "https://app.example.com"
}

mock_provider "aws" {}
mock_provider "helm" {}
mock_provider "random" {}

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
    result = "owner"
  }
}

override_resource {
  target = random_password.app_db
  values = {
    result = "app"
  }
}

override_resource {
  target = random_password.redis
  values = {
    result = "0123456789abcdef"
  }
}

run "app_and_migration_use_different_accounts" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }

  assert {
    condition     = nonsensitive(jsondecode(aws_secretsmanager_secret_version.bff.secret_string)).DATABASE_URL == "postgres://tooday_app_1:app@db.example.com:5432/tooday?sslmode=verify-full"
    error_message = "앱의 비밀이 앱 계정의 주소가 아니다"
  }

  assert {
    condition     = nonsensitive(jsondecode(aws_secretsmanager_secret_version.bff_migrate.secret_string)) == { DATABASE_URL = "postgres://tooday:owner@db.example.com:5432/tooday?sslmode=verify-full" }
    error_message = "마이그레이션의 비밀은 소유자 계정의 주소 하나여야 한다"
  }
}
