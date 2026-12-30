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
for m in new any nowait; do use $m; echo "PROBE == $m"; bun test ./scripts/chrome.test.ts; sed -i 's/timeoutMs = 20_000/timeoutMs = 3_000/' $f; timeout 100 bun rv377/probe.ts $m 10 | grep outcome; done
cp /tmp/new.ts $f; sub '      if (!loaderId) throw new Error(`${address}: 문서를 새로 열지 않았다`);
' ''; echo "PROBE == no guard"; bun test ./scripts/chrome.test.ts
