set -uo pipefail
if [ "$1" = main ]; then git fetch -q --depth 1 origin d89185b91 2>/dev/null || git fetch -q --depth 1 origin main; git show FETCH_HEAD:apps/web/src/entities/task/summaries.ts > apps/web/src/entities/task/summaries.ts; fi
grep -n "initial" apps/web/src/entities/task/summaries.ts
T=scripts/signed-in-screens.test.ts
for i in $(seq 8); do bun -e 'const r = new Bun.RedisClient(process.env.REDIS_TEST_URL); await r.send("FLUSHALL", []); r.close()'; bun test ./$T > /tmp/o 2>&1; echo "##plain $1 $i exit $? $(grep -c '^(fail)' /tmp/o)"; grep '^(fail)' /tmp/o | sort -u | cut -c1-230; grep -m2 -A6 '^error' /tmp/o; done
sed -i "s/          await page.deleteCookie(ACCESS_COOKIE, api);/&\n          await Bun.sleep(300);/" $T; git diff --stat $T
for i in $(seq 4); do bun -e 'const r = new Bun.RedisClient(process.env.REDIS_TEST_URL); await r.send("FLUSHALL", []); r.close()'; bun test ./$T > /tmp/o 2>&1; echo "##after300ms $1 $i exit $?"; grep '^(fail)' /tmp/o | sort -u | cut -c1-230; grep -m2 -A6 '^error' /tmp/o; done
exit 0
