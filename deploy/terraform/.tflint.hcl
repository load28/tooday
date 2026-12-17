config {
  disabled_by_default = true
}

plugin "terraform" {
  enabled = true
}

rule "terraform_module_version" {
  enabled = true
  exact   = true
}

rule "terraform_module_pinned_source" {
  enabled = true
  style   = "semver"
}
