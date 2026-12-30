. rv377/lib.sh
sub "const { loaderId = '', errorText }" "const { loaderId, errorText }"
sub '      if (errorText) throw new Error(`${address}: ${errorText}`);
' '      if (errorText) throw new Error(`${address}: ${errorText}`);
      if (!loaderId) throw new Error(`${address}: 문서를 새로 열지 않았다`);
'
cat >> scripts/chrome.test.ts <<'T'

test('같은 문서 안의 이동은 연 것으로 보지 않는다', async () => {
  await page.open(addressOf('/first'));
  await expect(page.open(addressOf('/first#a'))).rejects.toThrow('문서를 새로 열지 않았다');
}, 30_000);
T
cp $f /tmp/new.ts
bun install --frozen-lockfile >/dev/null 2>&1
node_modules/.bin/tsc --noEmit -p scripts && echo TSC ok; node_modules/.bin/biome check scripts/chrome.ts scripts/chrome.test.ts | tail -2
for m in new any nowait child; do use $m; for i in $(seq 25); do bun test ./scripts/chrome.test.ts 2>&1 | grep -aE "\((pass|fail)\)" | sed 's/ \[.*//' | sort -u; done | sort | uniq -c | sed "s/^/PROBE $m /"; done
