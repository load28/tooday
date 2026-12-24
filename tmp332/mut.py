import sys
D='apps/web/src/entities/task/'; C=D+'server-cache.ts'; T=D+'task-sync.ts'
KEPT="[tasks.subscribeChanges(() => {}), projects.subscribeChanges(() => {})]"
M={
'kept':(C,KEPT,"[] as { unsubscribe(): void }[]"),
'null-open':(C,"if (options.initial.cursor !== null) void","void"),
'null-open-old':(C,"if (projectSeed) void","void"),
'late-unsub':(C,"          for (const subscription of kept) subscription.unsubscribe();","          setTimeout(() => { for (const subscription of kept) subscription.unsubscribe(); }, 0);"),
'late-end':(T,"        acting.delete(action);\n        prune();","        setTimeout(() => { acting.delete(action); prune(); }, 0);"),
'no-prune':(T,"        acting.delete(action);\n        prune();","        acting.delete(action);"),
'delta-not-awaited':(T,"    await rows.applyDelta(delta);","    void rows.applyDelta(delta);"),
'seq':(D+'source-rows.ts',"      await applyTaskChanges(tasks);\n      await applyProjectChanges(projects);","      await applyProjectChanges(projects);\n      await applyTaskChanges(tasks);"),
}
f,a,b=M[sys.argv[1]]; s=open(f).read(); assert s.count(a)==1,(sys.argv[1],s.count(a)); open(f,'w').write(s.replace(a,b))
