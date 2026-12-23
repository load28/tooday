p='apps/web/src/app/create-replay.test.ts'; s=open(p).read()
head=s[:s.index("describe('답을 잃은")]
open('apps/web/src/app/tmp276.test.ts','w').write(head+"""
it.each([1, 2])('옛 답: 200과 지워진 행(version 2) 뒤에 삭제 표식이 오면 (답의 version %s)', async (version) => {
  const { cache, changes } = await openAfterLostAnswer(success({ task: { ...task, version } }));
  await cache.commands.createTask(draft);
  changes.mockResolvedValueOnce({ tasks: [{ ...task, version: 2, syncSeq: 3, deleted: true }], projects: [], cursor: 3, hasMore: false });
  await cache.pull();
  void [notFound, project, appErrorCodeOf, APP_ERROR_CODES, describe];
  console.log('PROBE answer version', version, 'shown', JSON.stringify(shown(cache)));
  expect(shown(cache).tasks).toEqual(version === 2 ? ['t1'] : []);
});
""")
