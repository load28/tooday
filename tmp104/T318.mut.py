H='apps/web/src/entities/task/held-scopes.ts'; S='apps/web/src/entities/task/task-sync.ts'
TEST='cd apps/web && bunx --no-install vitest run src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts --reporter=dot'
BODY='''  function loadFor(entry: HeldScope, asker: object): Promise<void> {
    const failure = entry.failures.get(asker);
    if (failure) return failure;
    const answer = load(entry);
    answer.catch(() => entry.failures.set(asker, answer));
    return answer;
  }
'''
MUTANTS=[
('범위를 안 가림',H,BODY,'  const everywhere = new WeakMap<object, Promise<void>>();\n'+BODY.replace('entry.failures','everywhere')),
('기억하지 않음',H,"    answer.catch(() => entry.failures.set(asker, answer));\n",""),
('누가 물었는지 안 가림',H,"entry.failures.get(asker)","entry.failures.get(entry)"),
('누가 물었는지 안 가림 2',H,"  function loadFor(entry: HeldScope, asker: object): Promise<void> {\n","  function loadFor(entry: HeldScope, _asker: object): Promise<void> {\n    const asker = entry;\n"),
('구독을 안 넘김',S,"subset.subscription ?? subset","subset"),
('원본 하나를 물은 쪽으로 봄',S,"subset.subscription ?? subset","holds"),
('받은 뒤에도 실패를 줌',H,"entry.loaded ? true : loadFor(entry, asker)","entry.failures.get(asker) ?? (entry.loaded ? true : loadFor(entry, asker))"),
('실패가 아니어도 기억',H,"answer.catch(() => entry.failures.set(asker, answer));","entry.failures.set(asker, answer);"),
]
