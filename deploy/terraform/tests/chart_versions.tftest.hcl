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

override_data {
  target = data.aws_availability_zones.available
  values = {
    names = ["ap-northeast-2a", "ap-northeast-2b", "ap-northeast-2c"]
  }
}

override_data {
  target = data.aws_caller_identity.current
  values = {
    account_id = "111122223333"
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
  target = module.container_log_collector_identity
}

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

run "argocd_values_come_only_from_values_file" {
  command = plan

  assert {
    condition     = length(helm_release.argocd.values) == 1
    error_message = "argo-cd 릴리스의 values가 argocd-values.yaml 하나가 아니다: ${length(helm_release.argocd.values)}개"
  }

  assert {
    condition     = yamldecode(helm_release.argocd.values[0]).global.image.tag == yamldecode(file("${path.module}/argocd-values.yaml")).global.image.tag
    error_message = "argo-cd 릴리스의 global.image.tag가 argocd-values.yaml과 다르다 — CI 지원 기간 검사는 argocd-values.yaml을 읽는다"
  }

  assert {
    condition     = helm_release.argocd.set == null && helm_release.argocd.set_list == null && helm_release.argocd.set_sensitive == null
    error_message = "argo-cd 릴리스에 set·set_list·set_sensitive가 있다 — values 위에 값을 덮어 argocd-values.yaml과 실제 설치 값이 갈라질 수 있다"
  }
}

run "metrics_server_values_only_pin_image_tag" {
  command = plan

  assert {
    condition     = length(helm_release.metrics_server.values) == 1
    error_message = "metrics-server 릴리스의 values가 하나가 아니다: ${length(helm_release.metrics_server.values)}개"
  }

  assert {
    condition     = helm_release.metrics_server.values[0] == file("${path.module}/metrics-server-values.yaml")
    error_message = "metrics-server 릴리스의 values가 metrics-server-values.yaml과 다르다 — 로컬 클러스터(scripts/local-cluster.sh)는 metrics-server-values.yaml을 읽는다"
  }

  assert {
    condition     = yamldecode(helm_release.metrics_server.values[0]) == { image = { tag = yamldecode(helm_release.metrics_server.values[0]).image.tag } }
    error_message = "metrics-server 릴리스의 values에 image.tag 말고 다른 값이 있다: ${helm_release.metrics_server.values[0]}"
  }

  assert {
    condition     = can(regex("^v(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)@sha256:[0-9a-f]{64}$", yamldecode(helm_release.metrics_server.values[0]).image.tag))
    error_message = "metrics-server 릴리스의 image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴이 아니다 — 차트는 덮은 태그에 v를 붙이지 않고 그대로 쓴다: ${yamldecode(helm_release.metrics_server.values[0]).image.tag}"
  }

  assert {
    condition     = helm_release.metrics_server.set == null && helm_release.metrics_server.set_list == null && helm_release.metrics_server.set_sensitive == null
    error_message = "metrics-server 릴리스에 set·set_list·set_sensitive가 있다 — values 위에 값을 덮어 이 테스트가 본 image.tag와 실제 설치 값이 갈라질 수 있다"
  }
}

run "helm_releases_match_pinned_charts" {
  command = plan

  assert {
    condition = {
      for name, release in { argocd = helm_release.argocd, metrics_server = helm_release.metrics_server } :
      name => { repository = release.repository, chart = release.chart, version = release.version }
      } == {
      for name, pin in jsondecode(file("${path.module}/../../scripts/ci/pinned-helm-charts.json")) :
      name => { repository = pin.repository, chart = pin.chart, version = pin.version }
    }
    error_message = "argo-cd·metrics-server 릴리스의 repository·chart·version이 scripts/ci/pinned-helm-charts.json과 다르다 — CI는 그 파일이 고정한 차트의 appVersion을 이미지 태그와 비교한다. 차트를 바꾸면 그 파일의 version과 sha256도 함께 바꾼다"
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
