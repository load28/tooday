module "probe_http_archive" {
  source = "https://example.com/vpc-module.zip"
}

module "probe_s3_archive" {
  source = "s3::https://s3-eu-west-1.amazonaws.com/example-bucket/vpc.zip"
}

module "probe_gcs_archive" {
  source = "gcs::https://www.googleapis.com/storage/v1/example-bucket/vpc.zip"
}

module "probe_git_major_tag" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=v6"
}

module "probe_git_minor_tag" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=6.9"
}

module "control_git_branch" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=main"
}

module "control_registry_range" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"
}
