H='apps/web/src/entities/task/held-scopes.ts'; S='apps/web/src/entities/task/task-sync.ts'
TEST='cd apps/web && ./node_modules/.bin/vitest run src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts --reporter=dot'
BODY='''  function answerFor(entry: HeldScope, asker: object): Promise<void> {
    const answer = entry.answers.get(asker) ?? load(entry);
    entry.answers.set(asker, answer);
    return answer;
  }
'''
MUTANTS=[
('범위를 안 가림',H,BODY,'  const everywhere = new WeakMap<object, Promise<void>>();\n'+BODY.replace('entry.answers','everywhere')),
('기억하지 않음',H,"    entry.answers.set(asker, answer);\n",""),
('누가 물었는지 안 가림',H,"  function answerFor(entry: HeldScope, asker: object): Promise<void> {\n","  function answerFor(entry: HeldScope, _asker: object): Promise<void> {\n    const asker = entry;\n"),
('구독을 안 넘김',S,"subset.subscription ?? subset","subset"),
('원본 하나를 물은 쪽으로 봄',S,"subset.subscription ?? subset","holds"),
('받은 뒤에도 앞의 답을 줌',H,"entry.loaded ? true : answerFor(entry, asker)","entry.answers.get(asker) ?? (entry.loaded ? true : answerFor(entry, asker))"),
('실패를 되물으면 잡지 않음',H,"      entry.refs++;\n","      if (!entry.answers.has(asker)) entry.refs++;\n"),
('실패한 뒤 새 쪽이 물어도 앞의 답',H,"?? load(entry);","?? (last ??= load(entry));\n    entry.pending ?? (last = undefined);"),
]
