set -uo pipefail
[ "$1" = old ] && git checkout -q a4048ac -- apps/bff/src/modules/task/insights.ts
cd apps/bff
NO_COLOR=1 bun test src --reporter=junit --reporter-outfile=/tmp/j.xml > /tmp/out 2>&1; echo "exit $?"
grep -aE '\(fail\)|^ *[0-9]+ (pass|fail|skip|todo|expect)|^Ran ' /tmp/out | tail -30
python3 - <<'P'
import xml.etree.ElementTree as E,re,hashlib
c=[re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}','U',(t.get('file')or'')+'|'+(t.get('classname')or'')+'|'+t.get('name')) for t in E.parse('/tmp/j.xml').iter('testcase')]
print('names',len(c),hashlib.sha256('\n'.join(sorted(c)).encode()).hexdigest()[:16], 'assertions',sum(int(t.get('assertions')or 0) for t in E.parse('/tmp/j.xml').iter('testcase')))
P
