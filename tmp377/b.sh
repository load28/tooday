echo "== no loaderId check"; bash tmp377/mut.sh 1 'if (!loaderId) throw' 'if (false) throw'
echo "== ignore errorText"; bash tmp377/mut.sh 1 'if (errorText) throw' 'if (false) throw'
echo "== clear"; bash tmp377/mut.sh 1 'shownLoaderIds.add(params.frame.loaderId);' '{ shownLoaderIds.clear(); shownLoaderIds.add(params.frame.loaderId); }'
echo "== first only"; bash tmp377/mut.sh 1 'shownLoaderIds.add(params' 'shownLoaderIds.size || shownLoaderIds.add(params'
echo "== never"; bash tmp377/mut.sh 1 'shownLoaderIds.add(params.frame.loaderId);' 'undefined;'
git show b71a5ff:scripts/chrome.ts > scripts/chrome.ts; echo "== old"; bash tmp377/mut.sh 1
git checkout scripts/chrome.ts; node_modules/.bin/tsc --noEmit -p scripts && echo tsc ok; node_modules/.bin/biome check scripts/chrome.ts scripts/chrome.test.ts
