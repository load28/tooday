import sys
P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
M={
 'oldready':(S,'    projectsArrived();\n','    void projectsArrived;\n    projectLoad.arriving()();\n'),
 'nosettle':(P,'    if (load.carriers.size === 0) await ask(load);\n',''),
 'noforget':(S,"    await projectRows.forget(missingFrom(answered.projects, held.projects));\n",""),
}
f,a,b=M[sys.argv[1]]; s=open(f).read(); assert s.count(a)==1; open(f,'w').write(s.replace(a,b))
