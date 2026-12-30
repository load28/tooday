. rv377/lib.sh
google-chrome --version
for m in new old any nowait child; do use $m; sed -i 's/timeoutMs = 20_000/timeoutMs = 3_000/' $f
[ $m = new ] && { sed -i 's/timeoutMs = 3_000/timeoutMs = 20_000/' $f; bun test ./scripts/chrome.test.ts; sed -i 's/timeoutMs = 20_000/timeoutMs = 3_000/' $f; }
timeout 400 bun rv377/probe.ts $m 100; done
