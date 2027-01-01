#!/usr/bin/env bash
set -uo pipefail
root="$(pwd)"
case "$1" in
  tf)
    cd deploy/terraform
    echo "::group::baseline"
    terraform fmt -check -recursive -diff; echo "fmt=$?"
    tflint --format=compact; echo "tflint=$?"
    terraform init -backend=false -lockfile=readonly -input=false >/dev/null; echo "init=$?"
    terraform validate; echo "validate=$?"
    terraform test -filter=tests/api_health_check.tftest.hcl 2>&1 | grep -v "target option\|exceptional situations\|current configuration\|Terraform specifically\|Resource targeting\|Note that the\|changes may not\|plan may not\|^│ *$\|^╵\|^╷"; echo "apitest=${PIPESTATUS[0]}"
    terraform test 2>&1 | tail -3; echo "test=${PIPESTATUS[0]}"
    (cd "$root" && bun test ./scripts/ci/terraform-app-secrets.test.ts 2>&1 | tail -15); echo "fakeaws=$?"
    echo "::endgroup::"
    cd "$root" && [ -f tmp404/READY ] && python3 tmp404/mut.py tf
    ;;
  bff)
    (cd apps/bff && bun test src/app.test.ts -t health 2>&1 | tail -15); echo "baseline=$?"
    [ -f tmp404/READY ] && python3 tmp404/mut.py bff
    ;;
esac
