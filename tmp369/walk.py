import subprocess
T='apps/bff/src/trpc/request-text.test.ts'
s=open(T).read()
s=s.replace("function textFieldsWithoutContract(path: string, schema: unknown): string[] {","function textFieldsWithoutContract(path: string, schema: unknown, isKept: (schema: unknown) => boolean = isNulFree): string[] {")
s=s.replace("textFieldsWithoutContract(`${path}.${key}`, entry)","textFieldsWithoutContract(`${path}.${key}`, entry, isKept)").replace("textFieldsWithoutContract(path, node.wrapped)","textFieldsWithoutContract(path, node.wrapped, isKept)").replace("textFieldsWithoutContract(path, option)","textFieldsWithoutContract(path, option, isKept)").replace("return isNulFree(schema) ? [] : [path];","return isKept(schema) ? [] : [path];")
s+='''
it('요청의 날짜 칸은 달력에 없는 날을 거부한다', () => {
  const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<string, { _def: { inputs: unknown[] } }>;
  const isDate = (schema: unknown) => {
    const field = schema as v.GenericSchema;
    return v.is(field, '2026-02-28') && !v.is(field, '2026-02');
  };
  const visit = (kept: (schema: unknown) => boolean) =>
    Object.entries(procedures).flatMap(([path, { _def }]) => _def.inputs.flatMap((input) => textFieldsWithoutContract(path, input, kept)));
  console.log('## 날짜 칸', JSON.stringify(visit((schema) => !isDate(schema))));
  expect(visit((schema) => !isDate(schema) || !v.is(schema as v.GenericSchema, '2026-02-30'))).toEqual([]);
});
'''
open(T,'w').write(s)
def run(name):
    r=subprocess.run("cd apps/bff && NO_COLOR=1 bun test src/trpc/request-text.test.ts",shell=True,capture_output=True,text=True)
    o=r.stdout+r.stderr
    print(f"## [walk] {name} | {'통과' if r.returncode==0 else '실패'} | "+' // '.join(l.strip() for l in o.splitlines() if '## 날짜' in l or '+   "' in l or 'error:' in l),flush=True)
run('그대로')
R='packages/shared/src/project.ts';p=open(R).read()
q=p.replace("export const projectDetailRequestSchema = v.object({","export const projectDetailRequestSchema = v.object({\n  since: v.optional(isoDateSchema),").replace("import { idRequestSchema }","import { idRequestSchema, isoDateSchema }")
assert p!=q; open(R,'w').write(q); run('새 요청 칸이 옛 스키마를 씀')
r=subprocess.run('cd packages/shared && NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
print('## [walk] 같은 변경을 packages/shared 테스트가',('잡음' if r.returncode else '놓침'))
open(R,'w').write(p)
