set -u
shape=$1; scenario=$2; port=$3
here=$(cd "$(dirname "$0")" && pwd)
export TF_IN_AUTOMATION=1 TF_CLI_ARGS="-no-color" AWS_ENDPOINT_URL="http://127.0.0.1:$port"
bun "$here/proxy.ts" $port & pid=$!; sleep 1
work=/tmp/w-$shape-$scenario; mkdir -p $work; cp $here/$shape/main.tf $work/; cd $work
terraform init -input=false >init.txt 2>&1 || { echo INIT-FAIL; tail -5 init.txt; }
apply() { local s=$SECONDS; terraform plan -input=false -out=p "$@" > plan.txt 2>&1; echo "  plan $*: $(grep -E '^(Plan:|No changes)|Error' plan.txt | tr '\n' ' ')"; terraform apply -input=false p > apply.txt 2>&1; echo "  apply exit $? ($((SECONDS-s))s) $(grep -E 'Apply complete|Error' apply.txt | cut -c1-200 | tr '\n' ' ')"; curl -s $AWS_ENDPOINT_URL/_/dump > dump.json; bun $here/report.ts; }
fail() { curl -s "$AWS_ENDPOINT_URL/_/fail?action=$1" >/dev/null; echo "  [fail: ${1:-none}]"; }
rotate() { if [ $shape = current ]; then apply -replace=random_password.db; else apply -var owner_version=$1; fi; }
again() { if [ $shape = current ]; then apply; else apply -var owner_version=$1; fi; }
echo "== $shape / $scenario"
case $scenario in
  fresh) apply; apply; echo " -- rotate"; rotate 2; again 2;;
  create-cut) fail 'PutSecretValue~bff-migrate'; apply; fail ''; apply;;
  modify-fails) apply; echo " -- rotate, ModifyDBInstance fails"; fail ModifyDBInstance; rotate 2; fail ''; echo " -- same apply again"; again 2; echo " -- one more rotation"; rotate 3; again 3;;
  modify-fails-then-bump) apply; echo " -- rotate, ModifyDBInstance fails"; fail ModifyDBInstance; rotate 2; fail ''; echo " -- bump instead of retry"; rotate 3; again 3;;
  secret-fails) apply; echo " -- rotate, writing bff-migrate fails"; fail 'PutSecretValue~bff-migrate'; rotate 2; fail ''; echo " -- same apply again"; again 2;;
  upgrade) apply; cp $here/readback/main.tf main.tf; shape=readback; echo " -- to readback"; apply; grep -E '^  # |forces replacement' plan.txt; echo " -- back to current"; cp $here/current/main.tf main.tf; shape=current; apply; grep -E '^  # |forces replacement' plan.txt;;
esac
grep -h -A6 Error apply.txt plan.txt | head -12
kill $pid
