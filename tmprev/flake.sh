set +e
t() { bun test "$@" ./scripts/lint-deps.test.ts > /tmp/o.$BASHPID 2>&1; echo "exit $? $(tail -4 /tmp/o.$BASHPID | tr '\n' ' ')"; }
left() { ls -d ${1:-/tmp}/lint-deps-* 2>/dev/null; git status --short; }
echo "--- sequential x6"; for i in $(seq 6); do t; done; left
echo "--- parallel 6 x2"; for k in 1 2; do for i in $(seq 6); do t & done; wait; done; left
echo "--- randomize"; t --randomize
echo "--- filter one"; bun test ./scripts/lint-deps.test.ts -t '위반이 256개여도' 2>&1 | tail -6
echo "--- odd TMPDIR"; mkdir -p "/tmp/a b/real"; ln -s "/tmp/a b/real" "/tmp/a b/link"; TMPDIR="/tmp/a b/link" t; left "/tmp/a b/link"
echo "--- hostile git"; b=$(git rev-parse HEAD); printf '[commit]\n gpgsign = true\n[core]\n hooksPath = /tmp/hooks\n[init]\n templateDir = /nope\n' > ~/.gitconfig
GIT_DIR=$PWD/.git GIT_WORK_TREE=$PWD GIT_INDEX_FILE=$PWD/.git/index GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=commit.gpgsign GIT_CONFIG_VALUE_0=true t; rm ~/.gitconfig; [ "$b" = "$(git rev-parse HEAD)" ] && echo same-head; git status --short
echo "--- other cwd"; (cd apps/web && bun test ../../scripts/lint-deps.test.ts 2>&1 | tail -4)
echo "--- inside hook-like env, no HOME"; env -u HOME PATH="$PATH" bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4
echo "--- interrupted"; timeout -s INT 2 bun test ./scripts/lint-deps.test.ts > /dev/null 2>&1; echo "exit $?"; left; rm -rf /tmp/lint-deps-*
echo "--- repo deps intact"; ls node_modules/dependency-cruiser apps/web/node_modules/@tanstack | wc -l; bun run lint:deps > /dev/null; echo $?
echo "--- messages: severity"; sed -i "/name: 'web-only-bff-entry'/{n;s/error/warn/}" .dependency-cruiser.cjs; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -v '(pass)' | head -60; git checkout .dependency-cruiser.cjs
echo "--- messages: missing row"; sed -i "s/  forbidden: \[/  forbidden: [{ name: 'new-rule', severity: 'error', from: { path: '^zzz' }, to: { path: '^apps' } },/" .dependency-cruiser.cjs; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -v '(pass)' | head -60; git checkout .dependency-cruiser.cjs
echo "--- messages: crash"; sed -i "0,/severity: 'error'/s//severity: 'oops'/" .dependency-cruiser.cjs; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -v '(pass)' | head -40; git checkout .dependency-cruiser.cjs
