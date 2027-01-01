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

override_resource {
  target = aws_cloudwatch_log_group.containers
  values = {
    arn = "arn:aws:logs:ap-northeast-2:111122223333:log-group:/tooday-production/containers"
  }
}

override_resource {
  target = module.container_log_collector_identity.aws_iam_role.this
  values = {
    arn  = "arn:aws:iam::111122223333:role/container-logs"
    name = "container-logs"
  }
}

override_resource {
  target = module.container_log_collector_identity.aws_iam_policy.custom
  values = {
    arn  = "arn:aws:iam::111122223333:policy/container-logs"
    name = "container-logs"
  }
}

override_resource {
  target = module.container_log_collector_identity.aws_iam_role_policy_attachment.custom
}

override_resource {
  target = module.container_log_collector_identity.aws_eks_pod_identity_association.this
}

run "log_group_keeps_logs_for_120_days_and_blocks_deletion" {
  command = plan

  plan_options {
    target = [aws_cloudwatch_log_group.containers]
  }

  assert {
    condition     = aws_cloudwatch_log_group.containers.name == "/tooday-production/containers"
    error_message = "로그 그룹 이름이 바뀌었다: ${aws_cloudwatch_log_group.containers.name}"
  }

  assert {
    condition     = aws_cloudwatch_log_group.containers.log_group_class == "STANDARD"
    error_message = "로그 그룹의 클래스가 STANDARD가 아니다. 다른 클래스는 지표 필터와 일부 조회를 쓸 수 없고, 만든 뒤에는 바꿀 수 없다."
  }

  assert {
    condition     = aws_cloudwatch_log_group.containers.retention_in_days == 120
    error_message = "보관 일수가 120일이 아니다: ${aws_cloudwatch_log_group.containers.retention_in_days}"
  }

  assert {
    condition     = aws_cloudwatch_log_group.containers.deletion_protection_enabled == true
    error_message = "로그 그룹의 삭제 보호가 켜져 있지 않다."
  }
}

run "collector_can_only_write_to_the_log_group" {
  command = apply

  plan_options {
    target = [
      helm_release.fluent_bit_collector,
      data.aws_iam_policy_document.container_logs_write,
    ]
  }

  assert {
    condition = [
      for s in jsondecode(data.aws_iam_policy_document.container_logs_write.json).Statement :
      merge(s, {
        Action   = toset(flatten([s.Action]))
        Resource = toset(flatten([s.Resource]))
      })
      ] == [{
        Sid      = "WriteContainerLogs"
        Effect   = "Allow"
        Action   = toset(["logs:CreateLogStream", "logs:PutLogEvents"])
        Resource = toset(["arn:aws:logs:ap-northeast-2:111122223333:log-group:/tooday-production/containers:*"])
    }]
    error_message = "수집기 권한이 이 로그 그룹의 스트림 만들기·쓰기 둘이 아니다: ${data.aws_iam_policy_document.container_logs_write.json}"
  }

  assert {
    condition     = module.container_log_collector_identity.iam_policy_name == "container-logs"
    error_message = "수집기 역할에 쓰기 정책이 붙지 않는다."
  }

  assert {
    condition = {
      for key, association in module.container_log_collector_identity.associations :
      key => {
        cluster_name    = association.cluster_name
        namespace       = association.namespace
        service_account = association.service_account
      }
      } == {
      this = {
        cluster_name    = "tooday-production"
        namespace       = "kube-system"
        service_account = "fluent-bit-collector"
      }
    }
    error_message = "Pod Identity 연결이 수집기의 ServiceAccount를 가리키지 않는다 — 어긋나면 수집기가 AWS 권한 없이 뜬다."
  }
}

run "collector_release_uses_the_values_file_and_three_names" {
  command = plan

  plan_options {
    target = [helm_release.fluent_bit_collector]
  }

  assert {
    condition = {
      namespace  = helm_release.fluent_bit_collector.namespace
      repository = helm_release.fluent_bit_collector.repository
      chart      = helm_release.fluent_bit_collector.chart
      version    = helm_release.fluent_bit_collector.version
      } == {
      namespace  = "kube-system"
      repository = "oci://ghcr.io/fluent/helm-charts"
      chart      = "fluent-bit-collector"
      version    = "1.2.1"
    }
    error_message = "수집기 릴리스의 네임스페이스·저장소·차트·버전이 바뀌었다. 버전을 올리면 docs/operations/deployment.md의 컨테이너 로그 절을 따라 다시 확인한다."
  }

  assert {
    condition     = length(helm_release.fluent_bit_collector.values) == 2
    error_message = "수집기 릴리스의 values가 둘이 아니다: ${length(helm_release.fluent_bit_collector.values)}개"
  }

  assert {
    condition     = helm_release.fluent_bit_collector.values[0] == file("${path.module}/fluent-bit-collector-values.yaml")
    error_message = "수집기 릴리스의 첫 values가 fluent-bit-collector-values.yaml과 다르다."
  }

  assert {
    condition = yamldecode(helm_release.fluent_bit_collector.values[1]) == {
      serviceAccount = { name = "fluent-bit-collector" }
      config = {
        env = {
          LOG_REGION     = "ap-northeast-2"
          LOG_GROUP_NAME = "/tooday-production/containers"
        }
      }
    }
    error_message = "수집기 릴리스의 둘째 values가 ServiceAccount 이름·리전·로그 그룹 이름 셋이 아니다: ${helm_release.fluent_bit_collector.values[1]}"
  }

  assert {
    condition     = helm_release.fluent_bit_collector.set == null && helm_release.fluent_bit_collector.set_list == null && helm_release.fluent_bit_collector.set_sensitive == null
    error_message = "수집기 릴리스에 set·set_list·set_sensitive가 있다 — values 위에 값을 덮어 이 테스트가 본 값과 실제 설치 값이 갈라질 수 있다."
  }
}

run "collector_reads_only_tooday_logs_and_never_gives_up_sending" {
  command = plan

  plan_options {
    target = [helm_release.fluent_bit_collector]
  }

  assert {
    condition = yamldecode(helm_release.fluent_bit_collector.values[0]).config == {
      service = {
        log_level               = "info"
        http_listen             = "0.0.0.0"
        health_check            = true
        "storage.max_chunks_up" = 32
        "scheduler.cap"         = 60
      }
      parsers = [{ name = "json-object", format = "json" }]
      pipeline = {
        inputs = [{
          name               = "tail"
          alias              = "tooday-containers"
          path               = "/var/log/containers/*_tooday_*.log"
          tag_regex          = "(?<pod_name>[^_/]+)_tooday_(?<container_name>.+)-[0-9a-f]{64}\\.log$"
          tag                = "<pod_name>.<container_name>"
          db                 = "$${STORAGE_PATH}/tail.db"
          read_from_head     = true
          refresh_interval   = 10
          "multiline.parser" = "cri"
          skip_long_lines    = true
          "storage.type"     = "filesystem"
        }]
        filters = [{
          name     = "parser"
          match    = "*"
          key_name = "log"
          parser   = "json-object"
        }]
        outputs = [{
          name                       = "cloudwatch_logs"
          alias                      = "cloudwatch"
          match                      = "*"
          region                     = "$${LOG_REGION}"
          log_group_name             = "$${LOG_GROUP_NAME}"
          log_stream_prefix          = "tooday."
          retry_limit                = "no_limits"
          "storage.total_limit_size" = "500M"
        }]
      }
    }
    error_message = "수집기 설정이 바뀌었다. 바꾼 값의 뜻은 docs/operations/deployment.md의 컨테이너 로그 절에 있고, 바꾸면 임시 클러스터에서 다시 확인한다."
  }

  assert {
    condition = {
      for key, value in yamldecode(helm_release.fluent_bit_collector.values[0]) :
      key => value if key != "config"
      } == {
      rbac              = { create = false }
      serviceAccount    = { automountToken = false }
      priorityClassName = "system-node-critical"
      tolerations       = [{ operator = "Exists" }]
      resources = {
        requests = { cpu = "50m", memory = "64Mi" }
        limits   = { memory = "256Mi" }
      }
      storage = { enabled = true }
      hostVolumes = [
        { name = "container-logs", hostPath = { path = "/var/log/containers", type = "Directory" }, mountPath = "/var/log/containers" },
        { name = "pod-logs", hostPath = { path = "/var/log/pods", type = "Directory" }, mountPath = "/var/log/pods" },
      ]
    }
    error_message = "config 밖의 수집기 값(API 권한·토큰, 우선순위, 뜨는 노드, 자원, 디스크 버퍼, 읽는 폴더)이 바뀌었다. 근거는 docs/operations/deployment.md의 컨테이너 로그 절과 docs/tasks/T239-container-logs-to-cloudwatch.md에 있다."
  }
}

run "retention_below_92_days_is_rejected" {
  command = plan

  plan_options {
    target = [aws_cloudwatch_log_group.containers]
  }

  variables {
    container_log_retention_days = 90
  }

  expect_failures = [var.container_log_retention_days]
}

run "retention_cloudwatch_does_not_accept_is_rejected" {
  command = plan

  plan_options {
    target = [aws_cloudwatch_log_group.containers]
  }

  variables {
    container_log_retention_days = 121
  }

  expect_failures = [var.container_log_retention_days]
}
