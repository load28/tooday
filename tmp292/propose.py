p='apps/bff/src/modules/task/adapters/adapters.test.ts'; s=open(p).read()
m="      it('다른 사용자의 프로젝트 ID면 PROJECT_NOT_FOUND다'"
assert s.count(m)==1
s=s.replace(m,"""      it('다른 사용자의 지워진 태스크 ID면 TASK_NOT_FOUND다', async () => {
        const { tasks } = await setup();
        await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
        await tasks.remove({ userId: USER_A, id: CLIENT_ID });
        await expect(tasks.create({ ...TASK_INPUT, userId: USER_B, id: CLIENT_ID })).rejects.toMatchObject(
          new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
        );
      });

"""+m)
open(p,'w').write(s)
