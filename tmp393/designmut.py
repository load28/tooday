s=open('tmp393/design.tsx').read()
P='apps/web/src/features/tasks/'
a=s.replace("    renameTask.mutate(","    setTitleDraft({ text: submitted, startedFrom: next });\n    renameTask.mutate("); assert a!=s
b=s.replace(" || next === task.title) {",") {"); assert b!=s
open(P+'designsent.tsx','w').write(a); open(P+'designnow.tsx','w').write(b)
m=open('tmp393/mine.tsx').read(); c=m.replace(" || title === task.title) {",") {"); assert c!=m
open(P+'minenow.tsx','w').write(c)
