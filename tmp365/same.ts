// 구문 토큰(주석 포함, 끝 쉼표 제외)으로 견준다
import ts from 'typescript';
const A = 'apps/bff/src/modules/auth/adapters/';
const read = (p: string) => Bun.file(p).text();
const src = async (p: string) => ts.createSourceFile(p, await read(p), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const tokens = (text: string) => {
  const s = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  const out: string[] = [];
  // 정규식·템플릿은 스캐너가 문맥 없이 읽으면 어긋날 수 있어 AST로 걷는다
  const f = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const walk = (n: ts.Node) => {
    if (n.getChildCount(f) === 0) {
      const full = n.getFullText(f), own = n.getText(f);
      const trivia = full.slice(0, full.length - own.length).split('\n').map((l) => l.trim()).filter(Boolean);
      out.push(...trivia, own);
      return;
    }
    n.getChildren(f).forEach(walk);
  };
  walk(f);
  return out.filter((t, i) => t !== '' && !(t === ',' && [')', ']', '}'].includes(out[i + 1] ?? '')));
};
type Item = { key: string; body: string };
const isTest = (e: ts.Expression) => /^(it|it\.each\([\s\S]*\))$/.test(e.getText());
const collect = (f: ts.SourceFile) => {
  const tests: Item[] = [], rest: Item[] = [];
  const visit = (nodes: readonly ts.Statement[], path: string) => {
    for (const s of nodes) {
      const full = tokens(s.getFullText().trim()).join('\u0001');
      if (ts.isImportDeclaration(s)) continue;
      if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)) {
        const c = s.expression;
        if (isTest(c.expression)) { tests.push({ key: `${path}/${c.arguments[0]?.getText()}`, body: full }); continue; }
        const last = c.arguments.at(-1);
        if (/^describe(\.each\(\w+\))?$/.test(c.expression.getText()) && last && ts.isArrowFunction(last) && ts.isBlock(last.body)) {
          const n = c.arguments[0]?.getText().replace(/[`']/g, '').replace('${name}', '$name') ?? '';
          visit(last.body.statements, `${path}/${n}`); continue;
        }
      }
      if (ts.isForOfStatement(s) && ts.isBlock(s.statement)) { visit(s.statement.statements, path); continue; }
      rest.push({ key: `${path}/${s.getText().slice(0, 60).split('\n')[0]?.replace(/^export /, '')}`, body: full.replace(/^export\u0001/, '') });
    }
  };
  visit(f.statements, '');
  return { tests, rest };
};
const all = async (ps: string[]) => { const c = (await Promise.all(ps.map(src))).map(collect); return { tests: c.flatMap((x) => x.tests), rest: c.flatMap((x) => x.rest) }; };
const old = await all(['tmp365/old/adapters.test.ts.txt', 'tmp365/old/sql_refresh-tokens.test.ts.txt']);
const now = await all(['stores.fixture.ts', 'users.test.ts', 'refresh-tokens.test.ts', 'sql/refresh-tokens.test.ts'].map((p) => A + p));
for (const kind of ['tests', 'rest'] as const) {
  const [x, y] = [old[kind], now[kind]];
  const text = (i: Item) => `${i.key}\u0002${i.body}`;
  const [xs, ys] = [x.map(text).sort(), y.map(text).sort()];
  console.log(`@@same ${kind} old ${x.length} new ${y.length} ${JSON.stringify(xs) === JSON.stringify(ys) ? '같음' : '다름'}`);
  for (const i of x) if (!ys.includes(text(i))) console.log('  옛것만', i.key);
  for (const i of y) if (!xs.includes(text(i))) console.log('  새것만', i.key);
  if (kind === 'tests') {
    const order = (items: Item[], keep: Set<string>) => items.map(text).filter((t) => keep.has(t)).join('\u0003');
    for (const p of ['users.test.ts', 'refresh-tokens.test.ts', 'sql/refresh-tokens.test.ts']) {
      const part = (await all([A + p])).tests; const keep = new Set(part.map(text));
      console.log(`@@order ${p} ${part.length} ${order(old.tests, keep) === order(part, keep) ? '옛 순서 그대로' : '순서 다름'}`);
    }
  } else for (const i of y) console.log('   ', i.key);
}
