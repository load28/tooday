#!/usr/bin/env bash
set -uo pipefail
sed -i "/BackForwardCache/d" scripts/chrome.ts
once() { cat > apps/web/src/app/reopen-page.ts <<'T'
let reopening = false;

export function reopenPage(): void {
  if (reopening) return;
  reopening = true;
  window.location.reload();
}
T
}
plain() { echo "export const reopenPage = (): void => window.location.reload();" > apps/web/src/app/reopen-page.ts; }
build() { (cd apps/web && NODE_ENV=production bun run build > /tmp/build.log 2>&1) || { tail -40 /tmp/build.log; exit 1; }; }
for v in plain once; do
  $v; build; echo "=== $v"; for i in 1 2; do timeout 300 bun tmp297/scenes.ts 늦은문서 2>&1 | grep -E '^(localhost|app)|rror'; done
done
exit 0
