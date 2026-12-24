set -u
S=$(cd "$(dirname "$0")" && pwd); ROOT=$PWD; mkdir -p out
suite() { (cd apps/web && bun run test --reporter=json --outputFile="$ROOT/out/$1.json" > "$ROOT/out/$1.log" 2>&1); python3 "$S/sum.py" "out/$1.json" "$1" || tail -30 "out/$1.log"; }
for name in "$@"; do
  git checkout -q "$PRSHA" -- apps/web/src
  case $name in
    base) suite base; python3 "$S/sum.py" out/base.json base names > out/pr.names
      git rm -q --cached apps/web/src/app/trpc.fixture.ts; rm apps/web/src/app/trpc.fixture.ts; git checkout -q "$BASESHA" -- apps/web/src
      suite main; python3 "$S/sum.py" out/main.json main names > out/main.names
      wc -l out/*.names; diff out/main.names out/pr.names && echo "NAMES SAME";;
    main-*) git checkout -q "$BASESHA" -- apps/web/src; python3 "$S/mut.py" . "$name"; suite "$name";;
    types) cp "$S/probe.ts.txt" apps/web/src/app/probe.ts; (cd apps/web && bun run typecheck); rm apps/web/src/app/probe.ts;;
    *) python3 "$S/mut.py" . "$name" && suite "$name";;
  esac
done
exit 0
