#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH NO_COLOR=1
L=apps/web/src/features/auth/login-screen.tsx
D=apps/design-guide/src/screens/new-task.tsx
F=apps/web/src/shared/ui/field.tsx
rules() { grep -oE 'lint/correctness/noRestrictedElements|error web-[a-z-]+' | sort | uniq -c | tr '\n' ' '; }
case $1 in
all)
  echo "## biome"; biome check --diagnostic-level=error apps packages scripts 2>&1 | grep -E '━━|Found|Checked'
  echo "## typecheck"; bun run typecheck 2>&1 | grep -E 'error|Tasks:'
  echo "## lint:deps"; bun run lint:deps 2>&1 | tail -3
  echo "## lint-deps test"; bun test ./scripts/lint-deps.test.ts 2>&1 | grep -E '^\s*[0-9]+ (pass|fail)|\(fail\)|ark'
  echo "## web"; (cd apps/web && vitest run 2>&1 | grep -E 'Tests |Test Files|FAIL' | sort | uniq | head) ;;
mut)
  m() { name=$1; file=$2; shift 2; cp "$file" /tmp/orig; python3 - "$file" "$@" <<'PY'
import sys; f,a,b=sys.argv[1:4]; s=open(f).read(); assert a in s, a; open(f,'w').write(s.replace(a,b,1))
PY
    b=$(biome lint "$file" 2>&1); bs=$?; d=$(bun run lint:deps 2>&1); ds=$?
    echo "## $name | biome exit $bs: $(echo "$b" | rules) | lint:deps exit $ds: $(echo "$d" | rules)"
    cp /tmp/orig "$file"; }
  m '바꾸지 않음' $L "import" "import"
  m 'feature에 raw password input' $L '<Stack gap="2xl">' '<input type="password" maxLength={128} /><Stack gap="2xl">'
  m 'design-guide의 raw input(범위 밖)' $D '<input' '<input type="password" maxLength={128} /><input'
  m 'feature에서 Ark Field import' $L "import * as stylex" "import { Field } from '@ark-ui/react/field';
export const escaped = Field;
import * as stylex"
  m 'feature에서 @ark-ui/react 전체 import' $L "import * as stylex" "import { Field } from '@ark-ui/react';
export const escaped = Field;
import * as stylex"
  m 'shared/ui/field.tsx는 그대로(허용)' $F "import" "import"
  ;;
esac
exit 0
