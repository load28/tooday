import subprocess,re
S='packages/shared/src/insights.ts'
MAIN='ba4a87ce1e2c20c8112730223ad07416b84f8af7'
def sh(c): return subprocess.run(['bash','-c',c],capture_output=True,text=True,errors='replace')
WD_NEW="const weekday = v.picklist(WEEKDAYS);"
WD_NUM="const weekday = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6));"
def opt(field,wrap):
    def f(s):
        i=s.index('taskInsightsResponseSchema'); j=s.index('\n  '+field+': v.array(',i)+len('\n  '+field+': ')
        d=0;k=j
        while True:
            if s[k]=='(': d+=1
            if s[k]==')':
                d-=1
                if d==0: break
            k+=1
        return s[:j]+wrap+'('+s[j:k+1]+')'+s[k+1:]
    return f
M=[('그대로',lambda s:s),('요일을 number로',lambda s:s.replace(WD_NEW,WD_NUM))]
for f in ['daily','byTimeBucket','byWeekday','byProject','insights']:
    M.append((f+' optional',opt(f,'v.optional')))
M.append(('byWeekday nullable',opt('byWeekday','v.nullable')))
M.append(('overdue.tasks optional',lambda s:s.replace('tasks: v.array(taskSchema)','tasks: v.optional(v.array(taskSchema))')))
import sys
for side in [sys.argv[1]]:
    if side=='main': sh(f'git fetch -q --depth 1 origin {MAIN} && git checkout -q {MAIN} -- apps packages')
    src=open(S).read()
    for name,f in M:
        t=f(src)
        if t==src and name!='그대로': print(f'TYPES|{side}|{name}|바꿀 것이 없음',flush=True); continue
        open(S,'w').write(t)
        r=sh('cd apps/web && ../../node_modules/.bin/tsc --noEmit'); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
        errs=sorted({m.group(1)+':'+m.group(2)+' '+m.group(3) for m in re.finditer(r'(src/\S+?)\((\d+),\d+\): error (TS\d+)',o)})
        print(f'TYPES|{side}|{name}|exit {r.returncode}|{len(errs)}|'+' ; '.join(errs[:12]),flush=True)
    open(S,'w').write(src)
