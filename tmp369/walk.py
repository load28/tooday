import subprocess
T='apps/bff/src/trpc/request-text.test.ts'
s=open(T).read()
s=s.replace("schema: unknown): string[] {","schema: unknown, isKept: (schema: unknown) => boolean = isNulFree): string[] {")
s=s.replace("entry)","entry, isKept)",1) if False else s.replace("textFieldsWithoutContract(`${path}.${key}`, entry)","textFieldsWithoutContract(`${path}.${key}`, entry, isKept)").replace("(path, node.wrapped)","(path, node.wrapped, isKept)").replace("(path, option)","(path, option, isKept)").replace("return isNulFree(schema) ? []","return isKept(schema) ? []")
s+='''
it('요청의 날짜 칸은 달력에 없는 날을 거부한다', () => {
  const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<string, { _def: { inputs: unknown[] } }>;
  const accepts = (schema: unknown, text: string) => v.is(schema as v.GenericSchema, text);
  const isDate = (schema: unknown) => accepts(schema, '2026-02-28') && !accepts(schema, '2026-99-99');
  const visit = (kept: (schema: unknown) => boolean) =>
    Object.entries(procedures).flatMap(([path, { _def }]) => _def.inputs.flatMap((input) => textFieldsWithoutContract(path, input, kept)));
  console.log('## 날짜 칸', JSON.stringify(visit((schema) => !isDate(schema))));
  const open = visit((schema) => !isDate(schema) || !accepts(schema, '2026-02-30'));
  console.log('## 없는 날을 받는 칸', JSON.stringify(open));
  expect(open).toEqual([]);
});
'''
open(T,'w').write(s)
def run(name):
    r=subprocess.run("cd apps/bff && NO_COLOR=1 bun test src/trpc/request-text.test.ts",shell=True,capture_output=True,text=True)
    o=r.stdout+r.stderr
    print(f"## [walk] {name} | {'통과' if r.returncode==0 else '실패'} | "+' '.join(l for l in o.splitlines() if l.startswith('## ')),flush=True)
run('그대로')
R='packages/shared/src/project.ts';p=open(R).read()
q=p.replace("export const projectDetailRequestSchema = v.object({","export const projectDetailRequestSchema = v.object({\n  since: v.optional(isoDateSchema),").replace("import { idRequestSchema }","import { idRequestSchema, isoDateSchema }")
assert p!=q; open(R,'w').write(q); run('새 요청 칸이 옛 스키마를 씀'); open(R,'w').write(p)
