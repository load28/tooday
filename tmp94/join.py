p='apps/bff/src/app.test.ts'; s=open(p).read(); a="    const UNKNOWN_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';\n"; assert s.count(a)==1
s=s.replace(a,a+open('tmp94/join.txt').read()); s="import { TRPCClientError } from '../../web/src/zz94';\nimport { createSubmitOnce } from '../../web/src/shared/submit-once';\nimport { appErrorCodeOf } from '../../web/src/shared/trpc-error';\n"+s; open(p,'w').write(s)
open('apps/web/src/zz94.ts','w').write("export { TRPCClientError } from '@trpc/client';\n")
