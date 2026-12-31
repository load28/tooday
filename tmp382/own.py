import sys
p='apps/web/src/app/task-events.ts'; s=open(p).read(); v=sys.argv[1]
if v in('raw','own'): s=s.replace("import { safeRandomUUID } from '@tanstack/react-db';\n","")
if v=='raw': s=s.replace('safeRandomUUID()','crypto.randomUUID()')
if v=='own':
    s=s.replace("import { refreshSession }","import { safeRandomUUID } from '@/shared/random-uuid';\nimport { refreshSession }",1)
    open('apps/web/src/shared/random-uuid.ts','w').write(open('tmp382/random-uuid.ts').read().replace('randomUuid','safeRandomUUID'))
open(p,'w').write(s)
