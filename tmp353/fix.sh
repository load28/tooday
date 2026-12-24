#!/usr/bin/env bash
set -uo pipefail
cd apps/web; export NO_COLOR=1
T=src/app/idempotent-retry.test.ts; I=src/app/idempotent-retry.ts
python3 -I - <<'P'
t='src/app/idempotent-retry.test.ts'; s=open(t).read()
a="    expect(sentAt).toEqual([0, 300, 900]);\n"; assert s.count(a)==1
s=s.replace(a,a+"    expect(performance.now() - startedAt).toBe(900);\n"); open(t,'w').write(s)
P
r() { echo "## $1: $(node_modules/.bin/vitest run $T 2>&1 | grep -E 'Tests  ')"; }
r "end time asserted, product as is"
python3 -I - <<'P'
import sys
sys.argv=['x','retry','half','0/1']
src=open('../../tmp353/mut.py').read().split('SETUPS = {')[0]; g={}; exec(src,g)
m=[m for m in g['RETRY'] if m[0].startswith('I4')][0]; p=m[1].replace('apps/web/',''); s=open(p).read(); assert s.count(m[2])==1; open(p,'w').write(s.replace(m[2],m[3]))
P
r "end time asserted, I4"; git checkout -q $I
sed -i 's/baseDelayMs \* 2 \*\* (attempt - 1)/baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random())/' $I; git diff --stat $I
r "random 0.5, I2"
sed -i "s/^    const startedAt = performance.now();/    vi.spyOn(Math, 'random').mockReturnValue(1);\n&/; s/^    vi.useRealTimers();/&\n    vi.restoreAllMocks();/" $T
r "random 1, I2"; git checkout -q $I; r "random 1, product as is"; git checkout -q $T
cat > src/app/tmp353.test.ts <<'P'
// @vitest-environment jsdom
import { createBrowserHistory } from '@tanstack/react-router';
import { it } from 'vitest';

it('probe', () => {
  const first = createBrowserHistory();
  first.push('/a');
  first.push('/b');
  first.flush();
  const before = [window.history.state?.__TSR_index, first.canGoBack()];
  const second = createBrowserHistory();
  console.log('##', JSON.stringify({ key: window.history.state?.__TSR_key, before, after: [window.history.state?.__TSR_index, second.canGoBack()] }));
});
P
for s in "Math.random = () => 0.5;" "let drawn = 0;\nMath.random = () => 0.5 + drawn++ * 2 ** -30;" "export {};"; do
  printf "%b\n" "$s" > vitest.setup.ts; echo "## setup: ${s:0:40}"; node_modules/.bin/vitest run src/app/tmp353.test.ts 2>&1 | grep -E '^##|Error|Tests  '
done
exit 0
