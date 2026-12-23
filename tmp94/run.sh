git apply tmp94/295.diff || exit 1
python3 - <<'P'
p='apps/bff/src/platform/db/migrations.ts'; s=open(p).read(); a='            limit batch_size\n'; assert s.count(a)==1; open(p,'w').write(s.replace(a,'            limit least(batch_size, 1000)\n'))
P
cd apps/bff; for f in migrations audit-retention; do echo "== $f"; NO_COLOR=1 bun test src/platform/db/$f.test.ts 2>&1 | grep "(fail)\| pass$\| fail$\|^-  \|^+  "; done
