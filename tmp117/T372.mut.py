A='apps/bff/src/app.ts';L='apps/bff/src/trpc/compressed-lists.ts'
TEST='cd apps/bff; bun test src/compressed-lists.test.ts src/app.security.test.ts src/task.test.ts'
O="app.on('GET', COMPRESSED_LIST_PATHS, compress());"
G="['snapshot', 'range', 'changes', 'project', 'projects']"
MUTANTS=[('바꾸지 않음',A,O,O),('압축하지 않음',A,O,''),
('모든 답을 압축',A,O,"app.use('*', compress());"),
('업무의 답을 모두 압축',A,O,"app.use(`${TRPC_ENDPOINT}/*`, async (c, next) => (c.req.path.includes('task.') ? compress()(c, next) : next()));"),
('snapshot 빠짐',L,G,"['range', 'changes', 'project', 'projects']"),
('range 빠짐',L,G,"['snapshot', 'changes', 'project', 'projects']"),
('changes 빠짐',L,G,"['snapshot', 'range', 'project', 'projects']"),
('project 빠짐',L,G,"['snapshot', 'range', 'changes', 'projects']"),
('projects 빠짐',L,G,"['snapshot', 'range', 'changes', 'project']"),
('insights도',L,G,"['snapshot', 'range', 'changes', 'project', 'projects', 'insights']"),
]
