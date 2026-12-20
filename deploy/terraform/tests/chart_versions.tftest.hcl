variables {
  web_origin = "https://app.example.com"
}

mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = data.aws_availability_zones.available
    values = {
      names = ["ap-northeast-2a", "ap-northeast-2b", "ap-northeast-2c"]
    }
  }
}

mock_provider "helm" {}

override_module {
  target = module.vpc
  outputs = {
    vpc_id                     = "vpc-0123456789abcdef0"
    private_subnets            = ["subnet-0123456789abcdef0", "subnet-0123456789abcdef1", "subnet-0123456789abcdef2"]
    database_subnet_group_name = "tooday-production"
  }
}

override_module {
  target = module.eks
  outputs = {
    cluster_name                       = "tooday-production"
    cluster_endpoint                   = "https://example.eks.amazonaws.com"
    cluster_certificate_authority_data = ""
    node_security_group_id             = "sg-0123456789abcdef0"
  }
}

override_module {
  target = module.aws_lb_controller_identity
}

override_module {
  target = module.external_secrets_identity
}

mock_provider "random" {}

run "exact_chart_version_plans" {
  command = plan

  variables {
    argocd_chart_version = "9.1.5"
  }

  assert {
    condition     = helm_release.argocd.version == "9.1.5"
    error_message = "argo-cd 릴리스가 argocd_chart_version을 그대로 쓰지 않는다: ${helm_release.argocd.version}"
  }
}

run "exact_prerelease_with_build_metadata_plans" {
  command = plan

  variables {
    argocd_chart_version = "9.2.0-rc.1+build.5"
  }
}

run "missing_patch_is_rejected" {
  command = plan

  variables {
    argocd_chart_version = "9.1"
  }

  expect_failures = [var.argocd_chart_version]
}

run "v_prefix_is_rejected" {
  command = plan

  variables {
    argocd_chart_version = "v9.1.5"
  }

  expect_failures = [var.argocd_chart_version]
}

run "range_is_rejected" {
  command = plan

  variables {
    argocd_chart_version = "~9.1.5"
  }

  expect_failures = [var.argocd_chart_version]
}

run "leading_space_is_rejected" {
  command = plan

  variables {
    argocd_chart_version = " 9.1.5"
  }

  expect_failures = [var.argocd_chart_version]
}

run "trailing_newline_is_rejected" {
  command = plan

  variables {
    argocd_chart_version = "9.1.5\n"
  }

  expect_failures = [var.argocd_chart_version]
}
