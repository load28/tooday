set -u
cd deploy
probe_random='ephemeral "random_password" "probe" {
  length  = 64
  special = false
}

resource "aws_secretsmanager_secret_version" "probe" {
  secret_id                = aws_secretsmanager_secret.bff.id
  secret_string_wo         = jsonencode({ BFF_JWT_SECRET = ephemeral.random_password.probe.result })
  secret_string_wo_version = 1
}
'
probe_readback='ephemeral "aws_secretsmanager_secret_version" "probe" {
  secret_id = aws_secretsmanager_secret_version.probe.secret_id
}
'
run() {
  name=$1; shift
  echo "::group::$name"
  (cd "$name" && terraform validate -no-color; terraform test -no-color "$@") > "$name.out" 2>&1
  echo "exit $?"; cat "$name.out"
  echo "::endgroup::"
  echo "RESULT $name: $(grep -E '^(Success|Failure)!' "$name.out" | tail -1) / $(grep -c 'No ephemeral resource types' "$name.out") x mock-ephemeral"
}
for v in base mock real readback; do cp -r terraform "tf-$v"; done
printf '%s' "$probe_random" | tee tf-mock/probe.tf tf-real/probe.tf > tf-readback/probe.tf
printf '\n%s' "$probe_readback" >> tf-readback/probe.tf
sed -i '/^mock_provider "random" {}$/d' tf-real/tests/*.tftest.hcl tf-readback/tests/*.tftest.hcl
cat > tf-real/tests/probe.tftest.hcl <<'HCL'
variables {
  web_origin = "https://app.example.com"
}

mock_provider "aws" {}
mock_provider "helm" {}

override_data {
  target = data.aws_availability_zones.available
  values = {
    names = ["ap-northeast-2a", "ap-northeast-2b", "ap-northeast-2c"]
  }
}

run "write_only_value" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.probe]
  }

  assert {
    condition     = aws_secretsmanager_secret_version.probe.secret_string_wo == null
    error_message = "WO_NOT_NULL"
  }
}

run "ephemeral_in_assert" {
  command = apply

  plan_options {
    target = [aws_secretsmanager_secret_version.probe]
  }

  assert {
    condition     = length(ephemeral.random_password.probe.result) == 64
    error_message = "EPHEMERAL_ASSERT"
  }
}
HCL
for v in base mock real readback; do run "tf-$v"; done
cd tf-readback
go run github.com/hashicorp/terraform-config-inspect@v0.0.0-20260904064934-75d64de68c31 --json . > /tmp/ci.json
echo "INSPECT keys $(jq -c 'keys' /tmp/ci.json)"
echo "INSPECT iam $(jq -c '[.managed_resources|keys[]|select(test("aws_iam|pod_identity"))]' /tmp/ci.json)"
echo "INSPECT modules $(jq -c '[.module_calls|keys[]]' /tmp/ci.json)"
echo "INSPECT sample $(jq -c '.managed_resources["aws_iam_role_policy.external_secrets_read"]' /tmp/ci.json)"
