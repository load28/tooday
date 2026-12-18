module "m9_http" {
  source = "https://example.com/vpc-module.zip"
}

module "m9_s3" {
  source = "s3::https://s3-eu-west-1.amazonaws.com/example-bucket/vpc.zip"
}

module "m9_gcs" {
  source = "gcs::https://www.googleapis.com/storage/v1/example-bucket/vpc.zip"
}

module "m10_major" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=v6"
}

module "m10_minor" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=6.9"
}

module "control_branch" {
  source = "git::https://github.com/terraform-aws-modules/terraform-aws-vpc.git?ref=main"
}

module "control_range" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"
}
