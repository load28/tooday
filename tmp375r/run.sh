set -uo pipefail
export NO_COLOR=1
if [ $1 != same ]; then git fetch -q --depth=1 origin ad4fc9a2fc8e65d2d3d60bbc760a70b8ccc80333; git rm -rqf --cached apps/web/src scripts; rm -r apps/web/src scripts; git checkout -q FETCH_HEAD -- apps/web/src scripts; ls apps/web/src/shared/form-text-field.tsx 2>/dev/null; echo "## 코드 ad4fc9a (T375 전)"; fi
if [ $1 != same ]; then sed -i "s/^      if (errorText) throw new Error(.*/&\n      await Bun.sleep(300);/" scripts/chrome.ts; fi
if [ $1 = fix ]; then sed -i "s/let shownLoaderId = '';/const shownLoaderIds = new Set<string | undefined>();/; s/shownLoaderId = params.frame.loaderId;/shownLoaderIds.add(params.frame.loaderId);/; s/if (shownLoaderId !== loaderId)/if (!shownLoaderIds.has(loaderId))/" scripts/chrome.ts; fi
git diff -U0 HEAD -- scripts/chrome.ts | grep '^[+-]' | sed 's/^/## /'
bun test ./scripts/signed-in-screens.test.ts > /tmp/o 2>&1; echo "## 끝 $?"; grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail)|^error:' /tmp/o | sort | uniq -c | sed 's/^/## /'
exit 0
