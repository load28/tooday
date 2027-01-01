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
    terraform test 2>&1 | tail -80; echo "test=${PIPESTATUS[0]}"
    (cd "$root" && bun test ./scripts/ci/terraform-app-secrets.test.ts 2>&1 | tail -15); echo "fakeaws=$?"
    echo "::endgroup::"
    cd "$root" && python3 tmp404/mut.py tf
    ;;
  bff)
    (cd apps/bff && bun test src/app.test.ts -t health 2>&1 | tail -15); echo "baseline=$?"
    python3 tmp404/mut.py bff
    ;;
esac
