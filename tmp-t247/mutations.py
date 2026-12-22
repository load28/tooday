import re, subprocess, sys
T='packages/shared/src/task.ts'; A='packages/shared/src/auth.ts'; C='packages/shared/src/account.ts'; X='packages/shared/src/text.ts'
W='apps/bff/src/trpc/request-text.test.ts'; R='apps/bff/src/modules/task/router.ts'
MSG="저장할 수 없는 글자(U+0000)가 들어 있습니다"
def sub(path, old, new, count=1):
    s=open(path).read(); assert old in s,(path,old); open(path,'w').write(s.replace(old,new,count))
def text(body): open(X,'w').write("import * as v from 'valibot';\n\nexport const storableTextSchema = "+body+";\n")
ST='storableTextSchema'; TITLE='const taskTitleRequestSchema = v.pipe(storableTextSchema,'
LATE="v.string(), v.trim(), v.excludes('\\u0000', '"+MSG+"')"
EMAIL='  email: v.pipe(storableTextSchema, v.trim(), v.email()'; LOGIN='  email: v.pipe(storableTextSchema, v.trim(), v.minLength(1)'
NAME='  name: v.pipe(storableTextSchema, v.trim()'
UPD='  title: v.optional(taskTitleRequestSchema)'; CRE='  title: taskTitleRequestSchema'
RAW='v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(TASK_TITLE_MAX_LENGTH))'
def note(f): sub(T,'  color: projectColorSchema,\n});\n\n/** 프로젝트 상세','  color: projectColorSchema,\n  note: v.optional('+f+'),\n});\n\n/** 프로젝트 상세')
M={
'00-none': lambda: None,
'01-title': lambda: sub(T,TITLE,TITLE.replace(ST,'v.string()')),
'02-title-update-only': lambda: sub(T,UPD,'  title: v.optional('+RAW+')'),
'03-title-create-only': lambda: sub(T,CRE,'  title: '+RAW),
'04-project-name': lambda: sub(T,NAME,NAME.replace(ST,'v.string()')),
'05-signup-name': lambda: sub(A,NAME,NAME.replace(ST,'v.string()')),
'06-login-email': lambda: sub(A,LOGIN,LOGIN.replace(ST,'v.string()')),
'07-signup-email': lambda: sub(A,EMAIL,EMAIL.replace(ST,'v.string()')),
'08-default-message': lambda: text("v.pipe(v.string(), v.excludes('\\u0000'))"),
'09-message-with-input': lambda: text("v.pipe(v.string(), v.excludes('\\u0000', ({ input }) => `"+MSG+" ${input}`))"),
'10a-late-title': lambda: sub(T,TITLE+' v.trim()','const taskTitleRequestSchema = v.pipe('+LATE),
'10b-late-project-name': lambda: sub(T,NAME,'  name: v.pipe('+LATE),
'10c-late-signup-name': lambda: sub(A,NAME,'  name: v.pipe('+LATE),
'10d-late-login-email': lambda: sub(A,LOGIN,'  email: v.pipe('+LATE+', v.minLength(1)'),
'10e-late-signup-email': lambda: sub(A,EMAIL.replace(', v.email()',''),'  email: v.pipe('+LATE),
'11-trim-inside-contract': lambda: text("v.pipe("+LATE+")"),
'12-strip-nul': lambda: text("v.pipe(v.string(), v.transform((text) => text.replaceAll('\\u0000', '')))"),
'13-first-char-only': lambda: text("v.pipe(v.string(), v.check((text) => !text.startsWith('\\u0000'), '"+MSG+"'))"),
'14-last-char-only': lambda: text("v.pipe(v.string(), v.check((text) => !text.endsWith('\\u0000'), '"+MSG+"'))"),
'15-all-control-chars': lambda: text("v.pipe(v.string(), v.check((text) => [...text].every((char) => char >= ' '), '"+MSG+"'))"),
'16-control-chars-but-newline-tab': lambda: text("v.pipe(v.string(), v.check((text) => [...text].every((char) => char >= ' ' || char === '\\n' || char === '\\t'), '"+MSG+"'))"),
'17-literal-escape-too': lambda: text("v.pipe(v.string(), v.check((text) => !text.includes('\\u0000') && !text.includes('\\\\u0000'), '"+MSG+"'))"),
'18a-signup-password': lambda: sub(A,'password: v.pipe(v.string(), v.minLength(MIN','password: v.pipe(storableTextSchema, v.minLength(MIN'),
'18b-login-password': lambda: sub(A,'password: v.pipe(v.string(), v.minLength(1)','password: v.pipe(storableTextSchema, v.minLength(1)'),
'18c-new-password': lambda: (sub(C,'const newPasswordSchema = v.pipe(v.string()','const newPasswordSchema = v.pipe(storableTextSchema'), sub(C,"from './auth';\n","from './auth';\nimport { storableTextSchema } from './text';\n")),
'18d-current-password': lambda: (sub(C,'const currentPasswordSchema = v.pipe(v.string()','const currentPasswordSchema = v.pipe(storableTextSchema'), sub(C,"from './auth';\n","from './auth';\nimport { storableTextSchema } from './text';\n")),
'18e-refresh-token': lambda: sub(A,'refreshToken: v.optional(v.pipe(v.string()','refreshToken: v.optional(v.pipe(storableTextSchema',2),
'19a-new-field': lambda: sub(T,'  color: projectColorSchema,\n});\n\n/** 프로젝트 상세','  color: projectColorSchema,\n  note: v.optional(v.string()),\n});\n\n/** 프로젝트 상세'),
'19b-new-short-field': lambda: sub(T,'  color: projectColorSchema,\n});\n\n/** 프로젝트 상세','  color: projectColorSchema,\n  note: v.optional(v.pipe(v.string(), v.maxLength(3))),\n});\n\n/** 프로젝트 상세'),
'19c-new-field-in-variant': lambda: sub(T,"v.object({ kind: v.literal('projects') })","v.object({ kind: v.literal('projects'), search: v.optional(v.string()) })"),
'19d-second-input': lambda: (sub(R,'.input(taskIdRequestSchema).query','.input(taskIdRequestSchema).input(v.object({ note: v.optional(v.string()) })).query'), sub(R,"import { analyzeTaskPatterns","import * as v from 'valibot';\nimport { analyzeTaskPatterns")),
'19e-new-field-with-contract': lambda: (sub(T,'  color: projectColorSchema,\n});\n\n/** 프로젝트 상세','  color: projectColorSchema,\n  note: v.optional(storableTextSchema),\n});\n\n/** 프로젝트 상세')),
'19f-new-array-field': lambda: sub(T,'  color: projectColorSchema,\n});\n\n/** 프로젝트 상세','  color: projectColorSchema,\n  tags: v.optional(v.array(v.string())),\n});\n\n/** 프로젝트 상세'),
**{k:(lambda f: lambda: note(f))(f) for k,f in {
'21a-url': "v.pipe(v.string(), v.url())",
'21b-starts-with': "v.pipe(v.string(), v.startsWith('https://'))",
'21c-regex': "v.pipe(v.string(), v.regex(/^#\\S+/))",
'21d-min-300': "v.pipe(v.string(), v.minLength(300))",
'21e-email': "v.pipe(v.string(), v.email())",
'21f-late-contract': "v.pipe(v.string(), v.trim(), v.excludes('\\u0000'))",
'22a-OK-url-with-contract': "v.pipe(storableTextSchema, v.url())",
'22b-OK-regex-with-contract': "v.pipe(storableTextSchema, v.trim(), v.regex(/^#\\S+/))",
'22c-OK-min-300-with-contract': "v.pipe(storableTextSchema, v.minLength(300))",
'22d-OK-starts-with-contract': "v.pipe(storableTextSchema, v.startsWith('https://'))",
'22e-OK-date': "isoDateSchema",
}.items()},
'20a-walk-skips-unknown': lambda: sub(W,"'number', 'picklist', 'literal'","'number', 'picklist', 'literal', 'array'"),
'20b-walk-skips-variant': lambda: sub(W,'return node.options.flatMap((option) => textFieldsWithoutContract(path, option));','return [];'),
'20c-walk-skips-optional': lambda: sub(W,'return textFieldsWithoutContract(path, node.wrapped);','return [];'),
'20e-any-pipe-is-free': lambda: sub(W,'actions.some((action) => v.is(nulFreeFormat, action))','actions.length > 0'),
'20f-no-nested-pipe': lambda: sub(W,'isNulFree(first)','first === storableTextSchema'),
'20g-no-formats': lambda: sub(W,'isNulFree(first) || actions.some((action) => v.is(nulFreeFormat, action))','isNulFree(first)'),
'20h-url-as-format': lambda: sub(W,"  { schema: v.pipe(v.string(), v.isoTime()), value: '09:00' },","  { schema: v.pipe(v.string(), v.isoTime()), value: '09:00' },\n  { schema: v.pipe(v.string(), v.url()), value: 'https://a.com/x' },"),
'20i-date-dropped-from-schema': lambda: sub(T,'const isoDateSchema = v.pipe(v.string(), v.isoDate())','const isoDateSchema = v.pipe(v.string(), v.minLength(10))'),
'20j-uuid-dropped-from-schema': lambda: sub(T,"v.uuid('id는 UUID 형식이어야 합니다'), ",''),
'99-main-code': lambda: subprocess.run(['git','checkout','ba21e82','--',T,A],check=True),
}
shard,total=int(sys.argv[1]),int(sys.argv[2])
def run(cwd,files):
    p=subprocess.run(['bun','test',*files],cwd=cwd,capture_output=True,text=True,timeout=300)
    out=p.stdout+p.stderr
    names=[re.sub(r' \[[\d.]+m?s\]$','',l)[7:].replace('\0','<NUL>') for l in out.splitlines() if l.startswith('(fail)')]
    if p.returncode and not names: names=['EXIT %d: '%p.returncode+out[-600:]]
    return names
for i,(name,mutate) in enumerate(M.items()):
    if i%total!=shard: continue
    subprocess.run(['git','checkout','-q','HEAD','--','apps','packages'],check=True)
    mutate()
    s=run('packages/shared',['src']); w=run('apps/bff',['src/trpc/request-text.test.ts']); a=run('apps/bff',['src/app.test.ts'])
    n=len(s)+len(w)+len(a)
    print(f"== {name}: {'CAUGHT' if n else 'SURVIVED'} shared={len(s)} walk={len(w)} app={len(a)}",flush=True)
    for k,v in (('shared',s),('walk',w),('app',a)):
        for x in v[:4]: print(f'   [{k}] {x}')
subprocess.run(['git','checkout','-q','HEAD','--','apps','packages'],check=True)
