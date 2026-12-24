f=apps/web/src/routes/_app/_tabs/$1/route.tsx; sed -i '/  ssr: false,/d' $f; git diff --stat
echo "@@ $1에서 ssr: false를 뺌"
NO_COLOR=1 timeout 300 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail)'
