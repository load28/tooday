variable "region" {
  description = "AWS 리전"
  type        = string
  default     = "ap-northeast-2"
}

variable "environment" {
  description = "환경 이름 — 리소스 이름과 Secrets Manager 경로(tooday/<environment>/bff)에 쓴다"
  type        = string
  default     = "production"
}

variable "vpc_cidr" {
  description = "VPC 대역. k8s production overlay의 NetworkPolicy(<VPC_CIDR>)와 같게 둔다"
  type        = string
  default     = "10.0.0.0/16"
}

variable "kubernetes_version" {
  description = "EKS 클러스터의 쿠버네티스 버전. 이미 만든 클러스터는 EKS가 한 번에 한 마이너만 올리므로 사이 마이너를 한 단계씩 거쳐 올린다(docs/operations/deployment.md)"
  type        = string
  default     = "1.37"
}

variable "node_instance_types" {
  description = "관리형 노드 그룹 인스턴스 타입(amd64 — CI가 linux/amd64 이미지를 만든다)"
  type        = list(string)
  default     = ["t3.large"]
}

variable "node_min_size" {
  description = "관리형 노드 그룹의 최소 노드 수. 노드 그룹을 처음 만들 때 원하는 노드 수(desired_size)도 이 값으로 둔다"
  type        = number
  default     = 2
}

variable "node_max_size" {
  description = "관리형 노드 그룹의 최대 노드 수"
  type        = number
  default     = 6
}

variable "db_instance_class" {
  description = "RDS PostgreSQL 인스턴스 클래스"
  type        = string
  default     = "db.t4g.medium"
}

variable "db_multi_az" {
  description = "RDS Multi-AZ. 운영은 true를 권한다(비용 약 2배)"
  type        = bool
  default     = true
}

variable "redis_node_type" {
  description = "ElastiCache Redis 노드 타입. 복제 그룹의 노드 2개에 같이 쓴다"
  type        = string
  default     = "cache.t4g.small"
}

variable "redis_auth_token_version" {
  description = "Redis 토큰의 번호. 하나 올려 apply하면 새 토큰을 만들어 Secrets Manager의 redis-auth와 ElastiCache에 쓴다(docs/operations/deployment.md)"
  type        = number
  default     = 1
}

variable "db_owner_password_version" {
  description = "소유자의 DB 비밀번호 번호. 하나 올려 apply하면 새 비밀번호를 만들어 Secrets Manager의 db-owner와 bff-migrate, RDS에 쓴다(docs/security/incident-response.md 1.2)"
  type        = number
  default     = 1
}

variable "github_repository" {
  description = "이미지를 푸시할 GitHub 저장소(owner/name) — OIDC 역할의 신뢰 조건"
  type        = string
  default     = "load28/tooday"
}

variable "web_origin" {
  description = "웹 공개 주소(https://...). BFF CORS·쿠키 Origin 검사에 쓴다(참고용 출력)"
  type        = string
}

variable "api_host" {
  description = "API 공개 호스트 이름(예: api.example.com). k8s production overlay Ingress의 <API_HOST>와 같은 값이다. Route 53이 밖에서 https://<api_host>/health를 점검한다(docs/operations/deployment.md)"
  type        = string

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$", var.api_host))
    error_message = "api_host는 소문자 호스트 이름만 받는다(예: api.example.com). https://, 경로, 포트, 대문자, 끝의 점을 빼고 적는다."
  }
}

variable "operations_alert_emails" {
  description = "운영 경보를 받을 메일 주소. 주소마다 AWS가 보내는 확인 메일의 링크를 48시간 안에 눌러야 경보가 온다(docs/operations/deployment.md)"
  type        = set(string)

  validation {
    condition     = length(var.operations_alert_emails) > 0
    error_message = "operations_alert_emails가 비어 있다. 경보가 울려도 받는 사람이 없다."
  }
}

variable "argocd_chart_version" {
  description = "Argo CD Helm 차트(argo-cd) 버전. 바꾸면 argocd-values.yaml의 Argo CD 이미지 태그(global.image.tag), scripts/ci/pinned-helm-charts.json의 version·sha256, CI의 kustomize 버전을 함께 맞춘다(docs/operations/deployment.md)"
  type        = string
  default     = "10.20.12"

  validation {
    condition     = can(regex(local.chart_version_pattern, var.argocd_chart_version))
    error_message = "argocd_chart_version은 앞뒤 공백·v 접두·범위 없는 정확한 SemVer 2 버전(예: 9.1.5)이어야 한다. Helm은 그 밖의 값을 버전 제약으로 풀어 apply마다 다른 차트를 설치할 수 있다."
  }
}

variable "alb_access_log_retention_days" {
  description = "ALB 액세스 로그 보관 일수. S3가 이 일수 뒤 객체를 지운다"
  type        = number
  default     = 92

  validation {
    condition     = var.alb_access_log_retention_days >= 92 && floor(var.alb_access_log_retention_days) == var.alb_access_log_retention_days
    error_message = "alb_access_log_retention_days는 92 이상의 정수여야 한다. 연속한 3개월의 최장 길이가 92일이라 이보다 짧으면 3개월을 채우지 못하는 기간이 생긴다."
  }
}

variable "container_log_retention_days" {
  description = "컨테이너 로그 보관 일수. CloudWatch Logs가 이 일수가 지난 로그를 지운다. CloudWatch Logs가 받는 값 가운데 92일 이상인 것만 받는다"
  type        = number
  default     = 120

  validation {
    condition     = contains([120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.container_log_retention_days)
    error_message = "container_log_retention_days는 CloudWatch Logs가 받는 보관 일수 가운데 92 이상인 값(120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653)이어야 한다. 연속한 3개월의 최장 길이가 92일이라 이보다 짧으면 3개월을 채우지 못하는 기간이 생긴다."
  }
}
