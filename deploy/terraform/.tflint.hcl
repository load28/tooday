plugin "terraform" {
  enabled = true
  preset  = "all"
}

rule "terraform_module_version" {
  enabled = true
  exact   = true
}

rule "terraform_module_pinned_source" {
  enabled = false
}

rule "terraform_documented_variables" {
  enabled = true
  unique  = true
}

rule "terraform_documented_outputs" {
  enabled = true
  unique  = true
}

plugin "opa" {
  enabled   = true
  version   = "0.12.0"
  source    = "github.com/terraform-linters/tflint-ruleset-opa"
  signature = "attestation"
}
