variables {
  web_origin = "https://app.example.com"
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
    result = "owner-password-in-state"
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

run "generated_values_reach_the_secrets" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.bff, aws_secretsmanager_secret_version.bff_migrate]
  }
}
