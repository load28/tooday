import sys
P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts'
M={
 'earlyready':(S,"    const onlyHere = new Set(heldIn([scope]).tasks.map(({ id }) => id));","    if (scope) projectsArrived();\n    const onlyHere = new Set(heldIn([scope]).tasks.map(({ id }) => id));"),
 'noforget':(S,"    await projectRows.forget(missingFrom(answered.projects, held.projects));\n",""),
 'lateopen':(S,"    void openCollection(projects).catch(() => {});\n    return opened;","    return opened.finally(() => void openCollection(projects).catch(() => {}));"),
 'newready':(P,'        if (!load || waiting !== load) return;\n        waiting = undefined;\n        load.source.markReady();','        void load;\n        if (!waiting) return;\n        const now = waiting;\n        waiting = undefined;\n        now.source.markReady();'),
 'nosettle':(P,'    if (reads) await reads;\n','    if (reads) return;\n'),
 'noask':(S,'    projectLoad.askNow();\n',''),
 'norewind':(S,'    if (rewinds && realtime) feed.pullOrRetry();','    void rewinds;'),
 'nocursor':(S,'const rewinds = cursor.installed(snapshot.cursor);','const rewinds = cursor.current() === null && cursor.installed(snapshot.cursor);'),
}
f,a,b=M[sys.argv[1]]; s=open(f).read(); assert s.count(a)==1; open(f,'w').write(s.replace(a,b))
