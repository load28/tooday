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
  target = aws_secretsmanager_secret.bff
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-2:111122223333:secret:tooday/production/bff-AbCdEf"
  }
}

override_resource {
  target = aws_secretsmanager_secret.bff_migrate
  values = {
    arn = "arn:aws:secretsmanager:ap-northeast-2:111122223333:secret:tooday/production/bff-migrate-GhIjKl"
  }
}

override_resource {
  target = aws_iam_role.external_secrets
  values = {
    arn = "arn:aws:iam::111122223333:role/external-secrets"
  }
}

override_resource {
  target = aws_iam_role_policy.external_secrets_read
}

override_resource {
  target = aws_eks_pod_identity_association.external_secrets
}

run "external_secrets_reads_only_the_secrets_the_overlay_names" {
  command = apply

  plan_options {
    target = [
      helm_release.external_secrets,
      aws_secretsmanager_secret.bff,
      aws_secretsmanager_secret.bff_migrate,
    ]
  }

  assert {
    condition = [
      for s in jsondecode(aws_iam_role_policy.external_secrets_read.policy).Statement :
      merge(s, {
        Action   = toset(flatten([s.Action]))
        Resource = toset(flatten([s.Resource]))
      })
      ] == [{
        Sid    = "ReadBffSecrets"
        Effect = "Allow"
        Action = toset(["secretsmanager:GetSecretValue"])
        Resource = toset([
          for document in split("\n---\n", file("${path.module}/../k8s/overlays/production/external-secret.yaml")) :
          lookup(
            { for secret in [aws_secretsmanager_secret.bff, aws_secretsmanager_secret.bff_migrate] : secret.name => secret.arn },
            one(yamldecode(document).spec.dataFrom).extract.key,
            one(yamldecode(document).spec.dataFrom).extract.key,
          )
        ])
    }]
    error_message = "External Secrets의 권한이 production overlay의 ExternalSecret이 읽는 비밀의 GetSecretValue와 다르다: ${aws_iam_role_policy.external_secrets_read.policy}"
  }

  assert {
    condition     = aws_iam_role_policy.external_secrets_read.role == aws_iam_role.external_secrets.name
    error_message = "읽기 정책이 External Secrets의 역할에 붙지 않는다: ${aws_iam_role_policy.external_secrets_read.role}"
  }

  assert {
    condition = [
      for s in jsondecode(aws_iam_role.external_secrets.assume_role_policy).Statement :
      merge(s, { Action = toset(flatten([s.Action])) })
      ] == [{
        Effect    = "Allow"
        Action    = toset(["sts:AssumeRole", "sts:TagSession"])
        Principal = { Service = "pods.eks.amazonaws.com" }
    }]
    error_message = "역할을 맡을 수 있는 쪽이 EKS Pod Identity 하나가 아니다: ${aws_iam_role.external_secrets.assume_role_policy}"
  }

  assert {
    condition = {
      cluster_name    = aws_eks_pod_identity_association.external_secrets.cluster_name
      namespace       = aws_eks_pod_identity_association.external_secrets.namespace
      service_account = aws_eks_pod_identity_association.external_secrets.service_account
      role_arn        = aws_eks_pod_identity_association.external_secrets.role_arn
      } == {
      cluster_name    = "tooday-production"
      namespace       = helm_release.external_secrets.namespace
      service_account = "external-secrets"
      role_arn        = "arn:aws:iam::111122223333:role/external-secrets"
    }
    error_message = "Pod Identity 연결이 External Secrets의 ServiceAccount와 역할을 잇지 않는다"
  }

  assert {
    condition     = yamldecode(one(helm_release.external_secrets.values)) == { serviceAccount = { create = true, name = "external-secrets" } }
    error_message = "차트가 만드는 ServiceAccount가 Pod Identity 연결의 것과 다르다: ${one(helm_release.external_secrets.values)}"
  }

  assert {
    condition     = helm_release.external_secrets.set == null && helm_release.external_secrets.set_list == null && helm_release.external_secrets.set_sensitive == null
    error_message = "External Secrets 릴리스에 set·set_list·set_sensitive가 있다 — values 위에 값을 덮어 이 테스트가 본 ServiceAccount와 실제 설치 값이 갈라질 수 있다"
  }

  assert {
    condition = {
      for name, resource in {
        role           = aws_iam_role.external_secrets
        policy         = aws_iam_role_policy.external_secrets_read
        association    = aws_eks_pod_identity_association.external_secrets
        bff_secret     = aws_secretsmanager_secret.bff
        migrate_secret = aws_secretsmanager_secret.bff_migrate
      } : name => toset([for attribute, value in resource : attribute if !contains(["null", "\"\"", "[]", "{}"], jsonencode(value))])
      } == {
      role           = toset(["arn"])
      policy         = toset(["id"])
      association    = toset(["id"])
      bff_secret     = toset(["arn"])
      migrate_secret = toset(["arn"])
    }
    error_message = "PROBE"
  }

  assert {
    condition = jsonencode(aws_iam_role.external_secrets) == "PROBE"
    error_message = "PROBE-ROLE ${jsonencode(aws_iam_role.external_secrets)}"
  }
  assert {
    condition = jsonencode(aws_iam_role_policy.external_secrets_read) == "PROBE"
    error_message = "PROBE-POLICY ${jsonencode(aws_iam_role_policy.external_secrets_read)}"
  }
  assert {
    condition = jsonencode(aws_eks_pod_identity_association.external_secrets) == "PROBE"
    error_message = "PROBE-ASSOC ${jsonencode(aws_eks_pod_identity_association.external_secrets)}"
  }
  assert {
    condition = jsonencode(aws_secretsmanager_secret.bff) == "PROBE"
    error_message = "PROBE-SECRET ${jsonencode(aws_secretsmanager_secret.bff)}"
  }
}
