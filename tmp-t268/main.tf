terraform {
  required_providers {
    x = {
      source = "registry.lab.test:8443/a/x"
    }
  }
}

module "m" {
  source  = "registry.lab.test:8443/a/m/x"
  version = "1.0.0"
}
