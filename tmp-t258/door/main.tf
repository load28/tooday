terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "6.75.0" }
  }
}
provider "aws" {
  region                      = "ap-northeast-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}
resource "aws_security_group" "postgres" {
  name        = "tooday-production-postgres"
  description = "PostgreSQL from EKS nodes"
  vpc_id      = "vpc-0123456789abcdef0"
  #INGRESS
}
