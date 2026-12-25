set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
case $1 in
 mut) bun install --frozen-lockfile 2>&1 | tail -1; python3 tmp381/mut.py; (cd apps/web; for z in Asia/Seoul America/New_York; do TZ=$z vitest run 2>&1 | grep -E 'Tests | FAIL ' | sed "s#^#=> 웹 전체 $z #"; done) ;;
 same) git fetch -q --depth=1 origin f56177813f82edc72ee53446e3773bbaf0bbb91e; cp bun.lock /tmp/pr.lock; cp apps/web/package.json /tmp/pr.json
  git checkout -q FETCH_HEAD -- bun.lock; bun install 2>&1 | tail -1; cmp bun.lock /tmp/pr.lock && echo '## lock 같음'
  git checkout -q FETCH_HEAD -- apps/web/package.json bun.lock; git show FETCH_HEAD:apps/web/src/shared/time.ts > apps/web/src/shared/time-old.ts; bun install --frozen-lockfile 2>&1 | tail -1
  node --version; n=$(nproc); for k in $(seq 0 $((n-1))); do node tmp381/zones.ts $k $n & done; wait
  timeout 150 bun tmp381/firefox.ts ;;
esac
exit 0
