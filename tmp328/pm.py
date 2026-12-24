import sys
P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
M={
 'late':(S,"    const onlyHere = new Set(heldIn([scope]).tasks","    projectsArrived = projectLoad.arriving();\n    const onlyHere = new Set(heldIn([scope]).tasks"),
 'nosettle':(P,"    if (load.carriers.size === 0) await ask(load);","    if (load.carriers.size === 0 && carrier !== carrier) await ask(load);"),
 'noask':(S,"    projectLoad.askNow();\n",""),
}
f,a,b=M[sys.argv[1]]; s=open(f).read(); assert s.count(a)==1,sys.argv[1]; open(f,'w').write(s.replace(a,b))
