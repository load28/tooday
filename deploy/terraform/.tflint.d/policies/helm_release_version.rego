package tflint

import rego.v1

helm_releases := terraform.resources("helm_release", {"version": "string"}, {"expand_mode": "none"})

chart_version_pattern_locals := [local |
	some local in terraform.locals({})
	local.name == "chart_version_pattern"
]

chart_version_pattern := local.expr.value if {
	some local in chart_version_pattern_locals
	is_string(local.expr.value)
	regex.is_valid(local.expr.value)
}

missing_pattern_message := `local "chart_version_pattern"이 없어 helm_release의 차트 버전을 검사할 수 없다`

unusable_pattern_message := `local "chart_version_pattern"이 정적으로 알 수 있는 올바른 정규식 문자열이 아니어서 helm_release의 차트 버전을 검사할 수 없다`

missing_version_message := `helm_release에 version이 없다. 비우면 Helm이 apply마다 저장소의 최신 차트를 설치한다`

null_version_message := `helm_release의 version이 null이다. null은 비운 것과 같아 Helm이 apply마다 저장소의 최신 차트를 설치한다`

unknown_version_message := `helm_release의 version을 정적으로 알 수 없어 정확한 차트 버전인지 검사할 수 없다`

inexact_version_message := `helm_release의 version이 정확한 SemVer 2 버전이 아니다(앞뒤 공백·v 접두·범위·와일드카드 불가). Helm은 그 밖의 값을 버전 제약으로 풀어 apply마다 다른 차트를 설치할 수 있다`

deny_helm_release_chart_version contains issue if {
	count(chart_version_pattern_locals) == 0
	issue := tflint.issue(missing_pattern_message, terraform.module_range())
}

deny_helm_release_chart_version contains issue if {
	some local in chart_version_pattern_locals
	not chart_version_pattern
	issue := tflint.issue(unusable_pattern_message, local.expr.range)
}

deny_helm_release_chart_version contains issue if {
	some release in helm_releases
	not "version" in object.keys(release.config)
	issue := tflint.issue(missing_version_message, release.decl_range)
}

deny_helm_release_chart_version contains issue if {
	some release in helm_releases
	release.config.version.unknown
	issue := tflint.issue(unknown_version_message, release.config.version.range)
}

deny_helm_release_chart_version contains issue if {
	some release in helm_releases
	not release.config.version.unknown
	is_null(release.config.version.value)
	issue := tflint.issue(null_version_message, release.config.version.range)
}

deny_helm_release_chart_version contains issue if {
	pattern := chart_version_pattern
	some release in helm_releases
	is_string(release.config.version.value)
	not regex.match(pattern, release.config.version.value)
	issue := tflint.issue(inexact_version_message, release.config.version.range)
}
