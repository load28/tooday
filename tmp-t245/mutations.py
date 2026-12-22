import subprocess, sys, re
TASK='packages/shared/src/task.ts'
TR='apps/web/src/routes/_app/tasks/$taskId/route.tsx'
PR='apps/web/src/routes/_app/_tabs/projects/$projectId/route.tsx'
RULE="v.pipe(v.string(), v.uuid('id는 UUID 형식이어야 합니다'), v.toLowerCase())"
S='v.string()'
def rule(new): return [(TASK,RULE,new)]
M={
 '01 task id': [(TASK,"export const taskIdRequestSchema = v.object({\n  id: idRequestSchema,","export const taskIdRequestSchema = v.object({\n  id: v.string(),"),(TASK,"kind: v.literal('task'), ...taskIdRequestSchema.entries","kind: v.literal('task'), id: idRequestSchema")],
 '02 update.id': [(TASK,"export const updateTaskRequestSchema = v.object({\n  id: idRequestSchema,","export const updateTaskRequestSchema = v.object({\n  id: v.string(),")],
 '03 update.patch.projectId': [(TASK,"projectId: v.optional(v.nullable(idRequestSchema)),","projectId: v.optional(v.nullable(v.string())),")],
 '04 create.id': [(TASK,"   */\n  id: v.optional(idRequestSchema),\n  title","   */\n  id: v.optional(v.string()),\n  title")],
 '05 create.projectId': [(TASK,"v.optional(v.nullable(idRequestSchema), null)","v.optional(v.nullable(v.string()), null)")],
 '06 createProject.id': [(TASK,"id: v.optional(idRequestSchema),\n  name","id: v.optional(v.string()),\n  name")],
 '07 projectDetail.projectId': [(TASK,"export const projectDetailRequestSchema = v.object({\n  projectId: idRequestSchema,","export const projectDetailRequestSchema = v.object({\n  projectId: v.string(),"),(TASK,"kind: v.literal('project'), ...projectDetailRequestSchema.entries","kind: v.literal('project'), projectId: idRequestSchema")],
 '08 scope task': [(TASK,"kind: v.literal('task'), ...taskIdRequestSchema.entries","kind: v.literal('task'), id: v.string()")],
 '09 scope project': [(TASK,"kind: v.literal('project'), ...projectDetailRequestSchema.entries","kind: v.literal('project'), projectId: v.string()")],
 '10 default message': rule("v.pipe(v.string(), v.uuid(), v.toLowerCase())"),
 '11 message with input': rule("v.pipe(v.string(), v.uuid((issue) => `id는 UUID 형식이어야 합니다 ${issue.received}`), v.toLowerCase())"),
 '12 no toLowerCase': rule("v.pipe(v.string(), v.uuid('id는 UUID 형식이어야 합니다'))"),
 '13 lowercase only': rule("v.pipe(v.string(), v.regex(/^[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}$/u, 'id는 UUID 형식이어야 합니다'))"),
 '14 v4 only': rule("v.pipe(v.string(), v.regex(/^[\\da-f]{8}-[\\da-f]{4}-4[\\da-f]{3}-[89ab][\\da-f]{3}-[\\da-f]{12}$/iu, 'id는 UUID 형식이어야 합니다'), v.toLowerCase())"),
 '15 trim first': rule("v.pipe(v.string(), v.trim(), v.uuid('id는 UUID 형식이어야 합니다'), v.toLowerCase())"),
 '16 no check in task route': [(TR,"    if (!isEntityId(params.taskId)) throw notFound();\n","")],
 '17 no check in project route': [(PR,"    if (!isEntityId(params.projectId)) throw notFound();\n","")],
 '18a check after preload (task)': [(TR,"    if (!isEntityId(params.taskId)) throw notFound();\n",""),(TR,"    if (!data.tasks.has","    if (!isEntityId(params.taskId)) throw notFound();\n    if (!data.tasks.has")],
 '18b check after preload (project)': [(PR,"    if (!isEntityId(params.projectId)) throw notFound();\n",""),(PR,"    if (!data.projects.has","    if (!isEntityId(params.projectId)) throw notFound();\n    if (!data.projects.has")],
 '19a return instead of notFound (task)': [(TR,"if (!isEntityId(params.taskId)) throw notFound();","if (!isEntityId(params.taskId)) return;")],
 '19b return instead of notFound (project)': [(PR,"if (!isEntityId(params.projectId)) throw notFound();","if (!isEntityId(params.projectId)) return;")],
 '20a no existence check (task)': [(TR,"    if (!data.tasks.has(params.taskId)) throw notFound();\n","")],
 '20b no existence check (project)': [(PR,"    if (!data.projects.has(params.projectId)) throw notFound();\n","")],
 '21a create.projectId rejects null': [(TASK,"v.optional(v.nullable(idRequestSchema), null)","v.optional(idRequestSchema)")],
 '21b patch.projectId rejects null': [(TASK,"projectId: v.optional(v.nullable(idRequestSchema)),","projectId: v.optional(idRequestSchema),")],
 '22 create.id required': [(TASK,"   */\n  id: v.optional(idRequestSchema),\n  title","   */\n  id: idRequestSchema,\n  title")],
 '23 createProject.id required': [(TASK,"id: v.optional(idRequestSchema),\n  name","id: idRequestSchema,\n  name")],
 '24 isEntityId always true': [(TASK,"v.is(idRequestSchema, value)","value.length > 0")],
 '25 isEntityId by length': [(TASK,"v.is(idRequestSchema, value)","value.length === 36")],
 '26 isEntityId lowercase only': [(TASK,"v.is(idRequestSchema, value)","v.is(idRequestSchema, value) && value === value.toLowerCase()")],
 '27 isEntityId any case-insensitive trim': [(TASK,"v.is(idRequestSchema, value)","v.is(idRequestSchema, value.trim())")],
 '28 toUpperCase': rule("v.pipe(v.string(), v.uuid('id는 UUID 형식이어야 합니다'), v.toUpperCase())"),
}
SUITES={
 'web': ('apps/web',['bun','run','test','src/app/detail-routes.test.ts']),
}
def run():
    out={}
    for n,(cwd,cmd) in SUITES.items():
        p=subprocess.run(cmd,cwd=cwd,capture_output=True,text=True)
        t=re.sub(r'\x1b\[[0-9;]*m','',p.stdout+p.stderr)
        out[n]=(p.returncode,t)
    return out
def fails(t):
    return [l.strip()[:150] for l in t.splitlines() if l.startswith('(fail)') or re.match(r'\s*(FAIL|×)',l)]
M={k:x for k,x in M.items() if k[:2] in ('16','17','18','19','20','24','28')}
base=run()
for n,(c,t) in base.items():
    print('BASE',n,c, [l.strip() for l in t.splitlines() if re.match(r'\s*(\d+ (pass|fail)|Tests )',l)])
    if c: print(t[-6000:])
if any(c for c,_ in base.values()): sys.exit(1)
survived=[]
for name,edits in M.items():
    saved={}
    for f,a,b in edits:
        s=open(f).read(); saved.setdefault(f,s)
        assert s.count(a)==1,(name,a,s.count(a))
        open(f,'w').write(s.replace(a,b))
    r=run()
    for f,s in saved.items(): open(f,'w').write(s)
    killed=[n for n,(c,_) in r.items() if c]
    print(('KILLED  ' if killed else 'SURVIVED'),name,killed)
    for n in killed:
        fl=fails(r[n][1]); print('      ',n,len(fl),fl[:3],[l.strip()[:160] for l in r[n][1].splitlines() if 'Error:' in l][:3] or r[n][1][-400:])
    if not killed: survived.append(name)
    sys.stdout.flush()
print('TOTAL',len(M),'SURVIVED',survived)
