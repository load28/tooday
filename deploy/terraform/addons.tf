# 클러스터 애드온 — ALB 컨트롤러, External Secrets, metrics-server(HPA), Argo CD, Fluent Bit(컨테이너 로그 수집).
# 앱 자체는 Argo CD가 deploy/argocd/*.yaml로 배포한다(이 Terraform 밖).

locals {
  chart_version_pattern = "^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-((?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\\+([0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?$"
}

resource "helm_release" "aws_load_balancer_controller" {
  name       = "aws-load-balancer-controller"
  namespace  = "kube-system"
  repository = "https://aws.github.io/eks-charts"
  chart      = "aws-load-balancer-controller"
  version    = "3.8.0"

  values = [yamlencode({
    clusterName = module.eks.cluster_name
    region      = var.region
    vpcId       = module.vpc.vpc_id
    serviceAccount = {
      create = true
      name   = "aws-load-balancer-controller"
    }
  })]

  depends_on = [module.aws_lb_controller_identity]
}

resource "helm_release" "external_secrets" {
  name             = "external-secrets"
  namespace        = local.external_secrets.namespace
  create_namespace = true
  repository       = "https://charts.external-secrets.io"
  chart            = "external-secrets"
  version          = "3.0.0"

  values = [yamlencode({
    serviceAccount = {
      create = true
      name   = local.external_secrets.service_account
    }
  })]

  depends_on = [aws_iam_role_policy.external_secrets_read, aws_eks_pod_identity_association.external_secrets]
}

resource "helm_release" "metrics_server" {
  name       = "metrics-server"
  namespace  = "kube-system"
  repository = "https://kubernetes-sigs.github.io/metrics-server/"
  chart      = "metrics-server"
  version    = "3.14.0"

  values = [file("${path.module}/metrics-server-values.yaml")]

  depends_on = [module.eks]
}

resource "helm_release" "argocd" {
  name             = "argo-cd"
  namespace        = "argocd"
  create_namespace = true
  repository       = "https://argoproj.github.io/argo-helm"
  chart            = "argo-cd"
  version          = var.argocd_chart_version

  values = [file("${path.module}/argocd-values.yaml")]

  depends_on = [module.eks]
}

resource "helm_release" "fluent_bit_collector" {
  name       = "fluent-bit-collector"
  namespace  = local.container_log_collector.namespace
  repository = "oci://ghcr.io/fluent/helm-charts"
  chart      = "fluent-bit-collector"
  version    = "1.2.1"

  values = [
    file("${path.module}/fluent-bit-collector-values.yaml"),
    yamlencode({
      serviceAccount = {
        name = local.container_log_collector.service_account
      }
      config = {
        env = {
          LOG_REGION     = var.region
          LOG_GROUP_NAME = aws_cloudwatch_log_group.containers.name
        }
      }
    }),
  ]

  depends_on = [module.container_log_collector_identity]
}
