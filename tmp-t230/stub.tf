terraform {
  required_version = ">= 1.14"

  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = "~> 3.0"
    }
  }
}

provider "helm" {
  kubernetes = {
    config_path = pathexpand("~/.kube/config")
  }
}

variable "install_lbc" {
  type = bool
}

variable "metrics_server_replicas" {
  type = number
}

module "eks" {
  source = "./stub"
}

module "vpc" {
  source = "./stub"
}

module "aws_lb_controller_identity" {
  source = "./stub"
}

module "external_secrets_identity" {
  source = "./stub"
}
