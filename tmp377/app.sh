if [ $1 = nowait ]; then sed -i 's/!shownLoaderIds.has(loaderId)/false/' scripts/chrome.ts; fi
if [ $1 = any ]; then sed -i 's/!shownLoaderIds.has(loaderId)/!shownLoaderIds.size/' scripts/chrome.ts; fi
git diff --stat
for i in $(seq $2); do bun -e 'const r=new Bun.RedisClient("redis://localhost:6379"); await r.send("FLUSHALL",[]); r.close()'
timeout 110 bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE "\(fail\)|^ *[0-9]+ (pass|fail)|error:|Ran " | cut -c1-200 | uniq | head -12; echo "exit ${PIPESTATUS[0]}"; done
