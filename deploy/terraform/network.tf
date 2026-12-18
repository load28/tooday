data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name = "tooday-${var.environment}"
  azs  = slice(data.aws_availability_zones.available.names, 0, 3)
}

# 퍼블릭(ALB)·프라이빗(노드·Pod)·데이터베이스 서브넷을 3개 AZ에 둔다
module "vpc" {
  source = "https://github.com/terraform-aws-modules/terraform-aws-vpc/archive/refs/tags/v6.9.0.zip//terraform-aws-vpc-6.9.0"

  name = local.name
  cidr = var.vpc_cidr
  azs  = local.azs

  public_subnets   = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 8, i)]
  private_subnets  = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 4, i + 1)]
  database_subnets = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 8, i + 100)]

  enable_nat_gateway     = true
  one_nat_gateway_per_az = true

  create_database_subnet_group = true

  # AWS Load Balancer Controller가 ALB 서브넷을 찾는 태그
  public_subnet_tags = {
    "kubernetes.io/role/elb" = 1
  }
  private_subnet_tags = {
    "kubernetes.io/role/internal-elb" = 1
  }
}
