set +e
git show origin/main:scripts/lint-deps.mjs > scripts/lint-old.mjs || exit 9
P=apps/web/src/features/zz
cmp_run() {
  for v in old deps; do rm -rf node_modules/.cache/dependency-cruiser; s=$(date +%s%N); node scripts/lint-$v.mjs > /tmp/$v.out 2>/tmp/$v.err; c=$?; echo "$1 [$v] exit $c $(( ($(date +%s%N)-s)/1000000 ))ms lines $(wc -l < /tmp/$v.out) targets $(grep -cE '^(apps|packages)/[a-z-]+$' /tmp/$v.out)"; done
  sed -i 's/lint-old/lint-deps/g' /tmp/old.err
  cmp /tmp/old.out /tmp/deps.out && echo same-stdout || diff /tmp/old.out /tmp/deps.out | head -20
  cmp /tmp/old.err /tmp/deps.err && echo same-stderr
}
cmp_run "clean"; cat /tmp/deps.out
for n in 1 255 256 257 512; do
  rm -rf $P; mkdir -p $P
  for i in $(seq $n); do echo "import * as t from '@/routes/_app/route'; export const u$i = t;" > $P/p$i.ts; done
  cmp_run "violations $n"
done
bun run lint:deps > /dev/null 2>&1; echo "bun run exit $?"
rm -rf $P
mkdir -p $P; echo "import * as t from '@/routes/_app/route'; export const u = t;" > $P/p.ts
sed -i "s/severity: 'error'/severity: 'warn'/" .dependency-cruiser.cjs; cmp_run "warn only"; git checkout .dependency-cruiser.cjs; rm -rf $P
sed -i "0,/severity: 'error'/s//severity: 'oops'/" .dependency-cruiser.cjs; cmp_run "bad severity"; tail -5 /tmp/deps.err; git checkout .dependency-cruiser.cjs
sed -i "s/  forbidden: \[/  forbidden: [[/" .dependency-cruiser.cjs; cmp_run "syntax error"; tail -5 /tmp/deps.err; git checkout .dependency-cruiser.cjs
mkdir -p apps/zz packages; cmp_run "app without tsconfig"; tail -6 /tmp/deps.err; rmdir apps/zz
mkdir -p $P apps/zz; echo "import * as t from '@/routes/_app/route'; export const u = t;" > $P/p.ts; cmp_run "violation then crash"; rm -rf $P apps/zz
rm scripts/lint-old.mjs; git status --short
