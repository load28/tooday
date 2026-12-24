#!/usr/bin/env bash
F=apps/web/src/features/today/tmprv.ts
L() { rm -rf node_modules/.cache/dependency-cruiser; out=$(bun run lint:deps 2>&1); c=$?; echo "@@ $1 exit=$c $(echo "$out" | grep -oE 'error [a-z-]+: [^ ]+ → [^ ]+' | sort -u | tr '\n' ';')"; }
forms() { # 이름 모듈
  echo "import { $2 } from '@/app/$3'; export const y = $2;" > $F; L "$1 값 $3"
  echo "import type { $2 } from '@/app/$3'; export type Y = typeof $2;" > $F; L "$1 타입 $3"
  echo "import { $2 } from '../../app/$3'; export const y = $2;" > $F; L "$1 상대경로 $3"
  echo "export const y = () => import('@/app/$3');" > $F; L "$1 동적 $3"
  echo "export { $2 } from '@/app/$3.ts';" > $F; L "$1 다시내보내기 $3"; rm -f $F; }
L "PR규칙 그대로"
forms PR규칙 createTrpc trpc; forms PR규칙 sendBff bff-fetch; forms PR규칙 refreshSession refresh-session; forms PR규칙 resolveSsrCookieHeaders ssr-headers
for m in task-events session-cookies refresh-key response-free-errors runtime-config idempotent-retry reopen-page csp-nonce; do echo "export * from '@/app/$m';" > $F; L "PR규칙 $m"; done
# 전송을 또 나눈 파일
echo "export const auth = 1;" > apps/web/src/app/tmprv-listeners.ts; echo "export * from '@/app/tmprv-listeners';" > $F; L "PR규칙 새로 나눈 파일"; rm -f $F
python3 - <<'P'
p='.dependency-cruiser.cjs';s=open(p).read();a='apps/web/src/app/(trpc|bff-fetch|refresh-session|ssr-headers))';assert s.count(a)==1
open(p,'w').write(s.replace(a,'^apps/web/src/app/)'))
P
L "폴더규칙 그대로"
for m in trpc bff-fetch refresh-session ssr-headers task-events session-cookies refresh-key tmprv-listeners; do echo "export * from '@/app/$m';" > $F; L "폴더규칙 $m"; done
rm -f $F apps/web/src/app/tmprv-listeners.ts; git checkout -q .dependency-cruiser.cjs
sed -i "3a import '@/app/refresh-session';" apps/web/src/app/bff-fetch.ts; L "bff-fetch가 갱신을 가져옴"; git checkout -q apps
