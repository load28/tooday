#!/usr/bin/env bash
bun run typecheck 2>&1 | tail -5 | sed 's/^/@@ /'
bun run biome check apps docs .dependency-cruiser.cjs 2>&1 | tail -20 | sed 's/^/@@ /'
cd apps/web; for f in $(cd src/app; ls *.test.ts*); do bun run vitest run src/app/$f 2>&1 | grep -E '^ *Tests' | sed "s#^#@@ 혼자 $f #"; done
