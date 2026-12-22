set -u
export TF_IN_AUTOMATION=1 TF_CLI_ARGS="-no-color" TF_PLUGIN_CACHE_DIR=/tmp/plugins
mkdir -p /tmp/plugins
here=$PWD
port=4600
start() { port=$((port+1)); bun "$here/fake-aws.ts" $port & pid=$!; sleep 1; export AWS_ENDPOINT_URL="http://127.0.0.1:$port"; }
stop() { kill $pid; wait $pid 2>/dev/null; }
work() { rm -rf /tmp/w; cp -r "$here/$1" /tmp/w; cd /tmp/w; terraform init -input=false >/dev/null || echo INIT-FAIL; }
apply() { terraform plan -input=false -out=p "$@" > plan.txt 2>&1; echo "  plan: $(grep -E '^(Plan:|No changes)|Error' plan.txt | tr '\n' ' ')"; terraform apply -input=false p > apply.txt 2>&1; echo "  apply exit $? $(grep -E 'Apply complete|Error' apply.txt | tr '\n' ' ')"; }
report() { curl -s $AWS_ENDPOINT_URL/_/dump > dump.json; bun "$here/report.ts" dump.json terraform.tfstate p; }
for v in old direct readback; do
  echo "== $v: fresh apply"; start; work $v; apply; report; apply; report
  echo "== $v: bff rotated outside"; curl -s -X POST $AWS_ENDPOINT_URL/_/put -d '{"name":"tooday/production/bff","value":"{\"BFF_JWT_SECRET\":\"rotated\",\"DATABASE_URL\":\"postgres://a:r1@x/y\",\"REDIS_URL\":\"rediss://:rt@x:1\"}"}'; echo; apply; report
  echo "== $v: rotated twice, unlabeled version removed"; curl -s -X POST $AWS_ENDPOINT_URL/_/put -d '{"name":"tooday/production/bff","value":"{\"BFF_JWT_SECRET\":\"rotated2\",\"DATABASE_URL\":\"postgres://a:r2@x/y\",\"REDIS_URL\":\"rediss://:rt2@x:1\"}"}'; curl -s $AWS_ENDPOINT_URL/_/prune; echo; apply; report
  stop
  echo "== $v: RDS fails first, then works"; start; work $v; apply -var rds_works=false; report; apply; report; stop
done
for v in direct readback; do
  echo "== old -> $v on existing state"; start; work old; apply; report; cp "$here/$v/main.tf" main.tf; apply; grep -E '^  # |forces replacement' plan.txt; report; stop
done
