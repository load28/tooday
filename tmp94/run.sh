if [ "$1" = race ]; then
  cp tmp94/race.test.ts apps/bff/src/tmp-race.test.ts; cd apps/bff; echo "== race"; NO_COLOR=1 bun test src/tmp-race.test.ts 2>&1 | grep -v "^$" | tail -15; echo "== end"; exit 0
fi
git apply tmp94/295.diff || exit 1
python3 - <<'P'
p='apps/bff/src/index.ts'; s=open(p).read()
for a,b in (('refreshTokens, logger, runJob }','refreshTokens, logger }'),('new SqlTombstonePruner(db), logger, runJob }','new SqlTombstonePruner(db), logger }')):
    assert s.count(a)==1; s=s.replace(a,b)
open(p,'w').write(s)
P
git diff --stat -- apps/bff/src/index.ts
echo "== typecheck"; NO_COLOR=1 bun run typecheck 2>&1 | tail -4; echo "== tests"; (cd apps/bff; NO_COLOR=1 bun test 2>&1 | grep "(fail)\| pass$\| fail$"); echo "== end"
