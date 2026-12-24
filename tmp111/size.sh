set -u
cd apps/web; rm -rf .output; NODE_ENV=production NITRO_PRESET=node-server bun run build > /tmp/b 2>&1; grep -vE '^\.output|^dist' /tmp/b | tail -15
echo "## files"; find .output/public -type f -printf '%s %P\n' | sort -rn | head -60
echo "## total by ext"; find .output/public -type f | sed 's/.*\.//' | sort | uniq -c
echo "## nitro.json"; head -c 600 .output/nitro.json
echo "## static manifest sample"; grep -rlE 'immutable' .output/server | head; grep -rhoE '.{300}immutable.{300}' .output/server/index.mjs | head -3
BFF_PUBLIC_URL=http://localhost:3002 PORT=3000 node .output/server/index.mjs > /tmp/s 2>&1 & 
sleep 3
curl -s -D- -o /tmp/login.html -H 'Accept-Encoding: gzip, br' localhost:3000/login; wc -c /tmp/login.html
grep -oE '(src|href)="[^"]+"' /tmp/login.html | sort -u
tot=0; for u in $(grep -oE '/assets/[^"'"'"' )]+\.(js|css|woff2)' /tmp/login.html | sort -u); do
 s=$(curl -s -o /tmp/f -w '%{size_download} %{http_code}' -H 'Accept-Encoding: gzip, br' localhost:3000$u); echo "$u $s gz=$(gzip -9c /tmp/f | wc -c) br=$(node -e 'process.stdout.write(String(require("zlib").brotliCompressSync(require("fs").readFileSync("/tmp/f")).length))')"; done
u=$(grep -oE '/assets/[^"'"'"' )]+\.js' /tmp/login.html | head -1); echo "## headers $u"; curl -s -D- -o /dev/null -H 'Accept-Encoding: gzip, br' localhost:3000$u
curl -s -D- -o /dev/null localhost:3000/robots.txt
cd ../..; N=$(readlink -f apps/web/node_modules/nitro); echo "## nitro $N"; cat $N/package.json | grep '"version"'
grep -rln compressPublicAssets $N/dist | head; f=$(grep -rl 'Accept-Encoding\|accept-encoding' $N/dist/runtime | head -5); echo "$f"; for x in $f; do echo "=== $x"; cat $x; done
