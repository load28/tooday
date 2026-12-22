set -u
export TF_IN_AUTOMATION=1 TF_CLI_ARGS="-no-color" TF_PLUGIN_CACHE_DIR=/tmp/plugins
mkdir -p /tmp/plugins; here=$PWD/tmp-review; port=4700
start() { port=$((port+1)); bun "$here/fake.ts" $port > /dev/null & pid=$!; sleep 1; export AWS_ENDPOINT_URL="http://127.0.0.1:$port"; }
stop() { kill $pid; wait $pid 2>/dev/null; }
work() { rm -rf /tmp/w; cp -r "$here/$1" /tmp/w; cd /tmp/w; terraform init -input=false >/dev/null || echo INIT-FAIL; }
apply() { echo "-- $1"; shift; terraform plan -input=false -out=p "$@" > plan.txt 2>&1; grep -E '^(Plan:|No changes)|Error|^  # ' plan.txt; terraform apply -input=false p > apply.txt 2>&1; echo "  apply 종료 코드 $? $(grep -E 'Apply complete|Error' apply.txt | tr '\n' ' ')"; bun "$here/report.ts"; }
hit() { curl -s "$AWS_ENDPOINT_URL/_/$1"; echo " <- $1"; }
echo "== 1 정상 회전"; start; work pr; apply "첫 apply"; apply "번호 2" -var redis_auth_token_version=2; stop
echo "== 2 회전에서 ModifyReplicationGroup이 실패"; start; work pr; apply "첫 apply"; hit fail-modify; apply "번호 2 (실패)" -var redis_auth_token_version=2; apply "번호 2 다시" -var redis_auth_token_version=2; apply "번호 3" -var redis_auth_token_version=3; stop
echo "== 3 토큰은 들어갔는데 그 뒤의 기다림이 실패"; start; work pr; apply "첫 apply"; hit fail-after-modify; apply "번호 2 (실패)" -var redis_auth_token_version=2; apply "번호 2 다시" -var redis_auth_token_version=2; apply "번호 3" -var redis_auth_token_version=3; stop
echo "== 4 옮기기에서 ModifyReplicationGroup이 실패"; start; work old; apply "옛 코드"; cp "$here/pr/main.tf" main.tf; hit fail-modify; apply "PR (실패)"; apply "PR 다시"; stop
echo "== 5 콘솔에서 회전한 뒤 옮기기"; start; work old; apply "옛 코드"; curl -s -X POST $AWS_ENDPOINT_URL/_/put -d '{"name":"tooday/production/bff","value":"{\"BFF_JWT_SECRET\":\"console\",\"DATABASE_URL\":\"postgres://a:r1@x/y\",\"REDIS_URL\":\"rediss://:rt@x:1\"}"}'; echo; cp "$here/pr/main.tf" main.tf; apply "PR"; stop
echo "== 6 PR을 되돌리기"; start; work pr; apply "PR"; cp "$here/old/main.tf" main.tf; apply "옛 코드로"; apply "한 번 더"; stop
