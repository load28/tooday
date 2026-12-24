set -euo pipefail
git fetch -q --depth=1 origin 60b67514c0bee198d3921795a5fff2403026ed57; git worktree add -q /tmp/main 60b67514c0bee198d3921795a5fff2403026ed57
docker build -q -f apps/web/Dockerfile -t web-new .; (cd /tmp/main; docker build -q -f apps/web/Dockerfile -t web-main .)
for s in main:3100 new:3200; do n=${s%:*}; docker run -d --network host --read-only --tmpfs /tmp --name $n -e PORT=${s#*:} -e BFF_PUBLIC_URL=https://api.example.com -e BFF_INTERNAL_URL=http://127.0.0.1:3002 web-$n; docker cp -q $n:/app/.output/public /tmp/pub-$n; done
sleep 4; docker images --format '## {{.Repository}} {{.Size}}' | grep web-
node --version; node tmp346/headers.mjs
