set -u
here=$(cd "$(dirname "$0")" && pwd); repo=$(dirname "$here")
export TF_IN_AUTOMATION=1 TF_CLI_ARGS=-no-color AWS_ENDPOINT_URL=http://127.0.0.1:4600
bun "$here/proxy.ts" & proxy=$!
work=$(mktemp -d); cp -r "$here/stub" "$here/stub.tf" "$repo/deploy/terraform/.terraform.lock.hcl" "$work/"; cd "$work"
echo 'web_origin = "https://app.example.com"' > terraform.tfvars
use() {
  for f in data-stores secrets variables; do
    if [ "$1" = old ]; then git -C "$repo" show d1f9234a709643aa1f38473583924e2e0770299e:deploy/terraform/$f.tf > $f.tf; else cp "$repo/deploy/terraform/$f.tf" .; fi
  done
  sed -i 's/aws_security_group.postgres.id/"sg-0123456789abcdef0"/; s/aws_db_parameter_group.postgres.name/"tooday-production-pg16"/' data-stores.tf
  echo "  [code: $1]"
}
if [ "$2" = guard ]; then (cd "$repo" && python3 "$here/guard.py"); fi
only="-target=aws_secretsmanager_secret_version.bff_migrate -target=random_password.db"
apply() {
  terraform plan -input=false -out=p $only "$@" > plan.txt 2>&1; echo "  plan $* -> $(grep -hE '^(Plan:|No changes)|^Error' plan.txt | tr '\n' ' ')"
  [ -s p ] || { grep -A12 '^Error' plan.txt; return; }
  grep -E '^  # ' plan.txt | sed 's/^/     /'
  terraform apply -input=false p > apply.txt 2>&1; echo "  apply exit $? $(grep -hE '^Apply complete|Error: ' apply.txt | cut -c1-230 | tr '\n' ' ')"
  grep -h -A3 "GUARD" plan.txt apply.txt | head -8
  [ -f p ] && bun "$here/report.ts"; rm -f p
}
number() { apply -var "db_owner_password_version=$1"; }
fail() { curl -s "$AWS_ENDPOINT_URL/_/fail?action=$1" > /dev/null; echo "  [refuse: ${1:-none}]"; }
echo "== $1"
use new; terraform init -input=false > init.txt 2>&1 || { cat init.txt; exit 1; }
case $1 in
  rotate) number 1; number 2; number 2;;
  rds-refuses-then-same) number 1; fail ModifyDBInstance; number 2; fail ''; number 2; number 2; number 3; number 3;;
  rds-refuses-then-next) number 1; fail ModifyDBInstance; number 2; fail ''; number 3; number 3;;
  migrate-refuses-then-same) number 1; fail PutSecretValue~bff-migrate; number 2; fail ''; number 2;;
  first-create-cut) fail PutSecretValue~bff-migrate; number 1; fail ''; number 1;;
  first-rds-refused) fail CreateDBInstance; number 1; fail ''; number 1;;
  move-in-and-back) use old; apply; use new; number 1; use old; apply; apply;;
  back-then-replace) use new; number 1; use old; apply; apply -replace=random_password.db; apply;;
  move-in-refused) use old; apply; use new; fail ModifyDBInstance; number 1; fail ''; number 1; number 2;;
  debug-log) export TF_LOG=DEBUG; number 1; number 2; unset TF_LOG
    for k in rds dbOwner migrate; do for v in $(curl -s $AWS_ENDPOINT_URL/_/dump | python3 -c "import json,sys; print(*json.load(sys.stdin)['$k'])"); do echo "  $k plan.txt $(grep -c $v plan.txt) apply.txt $(grep -c $v apply.txt)"; done; done
    v=$(curl -s $AWS_ENDPOINT_URL/_/dump | python3 -c "import json,sys; print(json.load(sys.stdin)['rds'][-1])"); grep -h $v apply.txt | sed "s/$v/VALUE/g" | grep -oE '.{60}VALUE' | sort -u | head;;
esac
kill $proxy
