. tmp362/lib.sh
PGC=$(docker ps -q --filter ancestor=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a | head -1)
docker build -q -f apps/bff/Dockerfile -t tooday-bff . >/dev/null
v() { git checkout -q -- apps/web/vite.config.ts; sed -i "$2" apps/web/vite.config.ts; git diff --quiet apps/web/vite.config.ts && echo "바뀌지 않음 $1"; docker build -q -f apps/web/Dockerfile -t w-$1 . >/dev/null; check $1 w-$1 4; }
v off '/compressPublicAssets/d'
v no_br 's/, brotli: true//'
v no_gz 's/gzip: true, //'
v zstd_too 's/brotli: true/brotli: true, zstd: true/'
