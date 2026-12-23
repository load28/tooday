terraform {
  required_providers {
    x = {
      source = "localhost:8443/a/x"
    }
  }
}

module "m" {
  source  = "localhost:8443/a/m/x"
  version = "1.0.0"
}
