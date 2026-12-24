import ts from 'typescript';
const D = 'apps/bff/src/';
const tests = 'app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights'.split(' ').map((f) => `${D}${f}.test.ts`);
const fixtures = [`${D}app.fixture.ts`, `${D}task.fixture.ts`];
const tokens = (text: string) => {
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const walk = (n: ts.Node) => {
    const kids = n.getChildren(sf);
    if (kids.length === 0) {
      for (const r of ts.getLeadingCommentRanges(text, n.pos) ?? []) out.push(text.slice(r.pos, r.end));
      const t = n.getText(sf);
      if ([')', ']', '}'].includes(t) && out.at(-1) === ',') out.pop();
      if (t && t !== 'export') out.push(t);
    } else for (const k of kids) walk(k);
  };
  walk(sf);
  return out.join(' ');
};
const comments = (text: string) => [...text.matchAll(/^\s*\/\/.*$|\s\/\/ .*$|\/\*\*.*?\*\//gm)].map((m) => m[0].trim());
type Item = { chain: string; key: string; name: string };
function collect(path: string, text: string) {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const its: Item[] = [];
  const others: Item[] = [];
  const visit = (stmts: readonly ts.Statement[], chain: string[]) => {
    for (const s of stmts) {
      if (ts.isImportDeclaration(s)) continue;
      const src = text.slice(s.getFullStart(), s.end);
      const head = ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) ? s.expression : undefined;
      const callee = head?.expression.getText(sf) ?? '';
      if (head && callee.startsWith('describe')) {
        const fn = head.arguments[1] as ts.ArrowFunction;
        visit((fn.body as ts.Block).statements, [...chain, `${callee}(${head.arguments[0]?.getText(sf)})`]);
      } else (head && /^it\b/.test(callee) ? its : others).push({ chain: chain.join(' > '), key: tokens(src), name: src.trim().slice(0, 70).split('\n')[0] ?? '' });
    }
  };
  visit(sf.statements, []);
  return { its, others };
}
const old = await Bun.file('/tmp/old.ts').text();
const o = collect('old.ts', old);
const news = await Promise.all([...tests, ...fixtures].map(async (p) => ({ p, text: await Bun.file(p).text() })));
const n = news.map(({ p, text }) => ({ p, ...collect(p, text) }));
const diff = (a: string[], b: string[]) => { const r = [...b]; return a.filter((x) => { const i = r.indexOf(x); if (i < 0) return true; r.splice(i, 1); return false; }); };
for (const k of ['its', 'others'] as const) {
  const A = o[k].map((x) => x.key), B = n.flatMap((x) => x[k].map((y) => y.key));
  console.log(`## ${k} old=${A.length} new=${B.length}`);
  console.log('only old', diff(A, B)); console.log('only new', diff(B, A));
}
const A = comments(old), B = news.flatMap(({ text }) => comments(text));
console.log('## comments', A.length, B.length, 'only old', diff(A, B), 'only new', diff(B, A));
const count = (t: string) => t.split('expect(').length - 1;
console.log('## expect(', count(old), news.reduce((s, x) => s + count(x.text), 0));
for (const { p, its } of n) console.log(p, 'its', its.length, [...new Set(its.map((x) => x.chain))]);
for (const f of fixtures) {
  const text = news.find((x) => x.p === f)?.text ?? '';
  for (const m of text.matchAll(/^export (?:async )?(?:function|const|type) (\w+)/gm))
    console.log('use', f.split('/').at(-1), m[1], news.filter((x) => x.p !== f && new RegExp(`\\b${m[1]}\\b`).test(x.text)).length);
}
