H='apps/web/src/entities/task/held-scopes.ts'; S='apps/web/src/entities/task/task-sync.ts'
TEST='cd apps/web && ./node_modules/.bin/vitest run src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts --reporter=dot'
BODY='''  function answerFor(entry: HeldScope, asker: object): Promise<void> {
    const answer = entry.answers.get(asker) ?? load(entry);
    entry.answers.set(asker, answer);
    return answer;
  }
'''
MUTANTS=[
('한 번만 되새기고 잊음',H,"    entry.answers.set(asker, answer);\n","    if (entry.answers.has(asker)) entry.answers.delete(asker);\n    else entry.answers.set(asker, answer);\n"),
('커서가 만료되면 잊음',H,"for (const entry of held.values()) if (entry.pending) entry.outdated = true;","for (const entry of held.values()) { if (entry.pending) entry.outdated = true; entry.answers = new WeakMap(); }"),
('다시 연 화면의 실패는 기억하지 않음',H,"    entry.answers.set(asker, answer);\n","    if (!used.has(entry)) entry.answers.set(asker, answer);\n    used.add(entry);\n"),
]
MUTANTS[2]=(MUTANTS[2][0],H,BODY,"  const used = new WeakSet<HeldScope>();\n"+BODY.replace(MUTANTS[2][2],MUTANTS[2][3]))
