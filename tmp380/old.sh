set -e
cd apps/bff/src
for f in modules/auth/adapters/redis modules/auth/session-cutoff-cache/redis-cache platform/rate-limit/redis platform/sse-slots platform/redis/script; do
  git show FETCH_HEAD:apps/bff/src/$f.ts | sed "s#'\#bff/platform/redis/script'#'\#bff/platform/redis/script-old'#" > $f-old.ts
done
cp ../../../tmp380/diff.test.ts tmp380-diff.test.ts
