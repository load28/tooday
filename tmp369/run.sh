set -uo pipefail
case $1 in
mut) python3 tmp369/mut.py $2 ;;
*) cd apps/web; f="src/app/bff-fetch.test.ts src/app/ssr-headers.test.ts src/app/refresh-session.test.ts src/app/trpc.test.ts"
  t() { local bad=0 n=0; for s in $(seq $2 $3); do n=$((n+1)); NO_COLOR=1 "${@:4}" bun run test $f --sequence.shuffle --sequence.seed=$s > /tmp/o 2>&1 || { bad=$((bad+1)); grep -aE 'FAIL|Error' /tmp/o | head; }; done; echo "## $1 ${n}번 실패 $bad $(grep -aE ' Tests |Duration' /tmp/o | tr '\n' ' ')"; }
  case $1 in
  shuf) t 섞기 3000 3059 env ;;
  slow) t CPU20% 3100 3109 sudo -E env PATH=$PATH systemd-run -q --scope -p CPUQuota=20% ;;
  busy) for i in $(seq $(($(nproc)*4))); do (while :; do :; done) & done; t 바쁨 3200 3219 env; kill $(jobs -p) ;;
  esac ;;
esac
exit 0
