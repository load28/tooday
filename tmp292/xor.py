p='apps/bff/src/modules/task/create-replay.ts'; s=open(p).read()
a="created.userId !== userId || created.deleted"; assert a in s
open(p,'w').write(s.replace(a,"created.userId !== userId && !created.deleted || created.userId === userId && created.deleted"))
