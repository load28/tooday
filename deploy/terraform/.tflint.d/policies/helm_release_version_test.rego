package tflint

import rego.v1

exact_versions := [
	"1.2.3",
	"0.0.0",
	"10.20.30",
	"1.2.3-rc.1",
	"1.2.3-0",
	"1.2.3+build.5",
	"1.2.3-rc.1+b.2",
]

inexact_versions := [
	"",
	" 1.2.3",
	"1.2.3 ",
	"\t1.2.3",
	"1.2.3\n",
	"v1.2.3",
	"=1.2.3",
	"1.2",
	"1",
	"1.2.x",
	"1.2.*",
	"*",
	"~1.2.3",
	"^1.2.3",
	">=1.2.3",
	"1.2.3 || 1.2.4",
	"01.2.3",
	"1.02.3",
	"1.2.03",
	"1.2.3-",
	"1.2.3-01",
	"1.2.3+",
	"latest",
	"${x}",
]

hcl_string(value) := replace(replace(json.marshal(value), "${", "$${"), "%{", "%%{")

release_per_line(versions) := concat("\n", [line |
	some i, version in versions
	line := sprintf(`resource "helm_release" "r%d" { version = %s }`, [i, hcl_string(version)])
])

lines_of(issues) := {issue.range.start.line | some issue in issues}

messages_of(issues) := {issue.msg | some issue in issues}

exact_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": release_per_line(exact_versions)})

inexact_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": release_per_line(inexact_versions)})

test_exact_versions_pass if {
	issues := deny_helm_release_chart_version with terraform.resources as exact_version_resources
	count(issues) == 0
}

test_each_inexact_version_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as inexact_version_resources
	count(issues) == count(inexact_versions)
	lines_of(issues) == {line | some i, _ in inexact_versions; line := i + 1}
	messages_of(issues) == {inexact_version_message}
}

test_configured_pattern_is_usable if {
	chart_version_pattern
}

missing_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
resource "helm_release" "missing" {
  chart = "x"
}`})

test_missing_version_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as missing_version_resources
	messages_of(issues) == {missing_version_message}
	lines_of(issues) == {2}
	count(issues) == 1
}

null_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
resource "helm_release" "null" {
  version = null
}`})

test_null_version_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as null_version_resources
	messages_of(issues) == {null_version_message}
	lines_of(issues) == {3}
	count(issues) == 1
}

number_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
resource "helm_release" "number" {
  version = 1.2
}`})

test_number_version_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as number_version_resources
	messages_of(issues) == {inexact_version_message}
	count(issues) == 1
}

unknown_version_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
variable "chart_version" {}

module "charts" {
  source = "./charts"
}

resource "helm_release" "from_variable_without_default" {
  version = var.chart_version
}

resource "helm_release" "from_module_output" {
  version = module.charts.version
}`})

test_unknown_versions_are_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as unknown_version_resources
	messages_of(issues) == {unknown_version_message}
	lines_of(issues) == {9, 13}
	count(issues) == 2
}

variable_default_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
variable "exact" {
  default = "1.2.3"
}

variable "range" {
  default = "~1.2.3"
}

resource "helm_release" "exact_default" {
  version = var.exact
}

resource "helm_release" "range_default" {
  version = var.range
}`})

test_variable_defaults_are_checked if {
	issues := deny_helm_release_chart_version with terraform.resources as variable_default_resources
	messages_of(issues) == {inexact_version_message}
	lines_of(issues) == {15}
	count(issues) == 1
}

meta_argument_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
variable "release_count" {}

variable "releases" {}

resource "helm_release" "never_created" {
  count = 0
}

resource "helm_release" "unknown_count" {
  count = var.release_count
}

resource "helm_release" "per_item" {
  for_each = var.releases
  version  = each.value
}`})

test_releases_behind_meta_arguments_are_checked if {
	issues := deny_helm_release_chart_version with terraform.resources as meta_argument_resources
	messages_of(issues) == {missing_version_message, unknown_version_message}
	lines_of(issues) == {6, 10, 16}
	count(issues) == 3
}

mixed_resources(type, schema, options) := terraform.mock_resources(type, schema, options, {"main.tf": `
resource "helm_release" "missing" {
}

resource "helm_release" "null" {
  version = null
}

resource "helm_release" "range" {
  version = ">=1"
}

resource "helm_release" "exact" {
  version = "1.2.3"
}

resource "aws_s3_bucket" "other_type" {
}`})

test_each_bad_release_is_reported_once if {
	issues := deny_helm_release_chart_version with terraform.resources as mixed_resources
	messages_of(issues) == {missing_version_message, null_version_message, inexact_version_message}
	lines_of(issues) == {2, 6, 10}
	count(issues) == 3
}

no_locals(options) := terraform.mock_locals(options, {"main.tf": ""})

test_missing_pattern_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as exact_version_resources
		with terraform.locals as no_locals
	messages_of(issues) == {missing_pattern_message}
	count(issues) == 1
}

unknown_pattern_locals(options) := terraform.mock_locals(options, {"main.tf": `
variable "pattern" {}

locals {
  chart_version_pattern = var.pattern
}`})

null_pattern_locals(options) := terraform.mock_locals(options, {"main.tf": `
locals {
  chart_version_pattern = null
}`})

number_pattern_locals(options) := terraform.mock_locals(options, {"main.tf": `
locals {
  chart_version_pattern = 1
}`})

invalid_regex_pattern_locals(options) := terraform.mock_locals(options, {"main.tf": `
locals {
  chart_version_pattern = "("
}`})

test_unknown_pattern_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as inexact_version_resources
		with terraform.locals as unknown_pattern_locals
	messages_of(issues) == {unusable_pattern_message}
	lines_of(issues) == {5}
	count(issues) == 1
}

test_null_pattern_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as inexact_version_resources
		with terraform.locals as null_pattern_locals
	messages_of(issues) == {unusable_pattern_message}
	count(issues) == 1
}

test_number_pattern_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as inexact_version_resources
		with terraform.locals as number_pattern_locals
	messages_of(issues) == {unusable_pattern_message}
	count(issues) == 1
}

test_invalid_regex_pattern_is_reported if {
	issues := deny_helm_release_chart_version with terraform.resources as inexact_version_resources
		with terraform.locals as invalid_regex_pattern_locals
	messages_of(issues) == {unusable_pattern_message}
	count(issues) == 1
}
