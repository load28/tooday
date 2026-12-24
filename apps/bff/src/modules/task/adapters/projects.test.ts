import { describe, expect, it } from 'bun:test';
import { IMPLEMENTATIONS, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';

describe.each(IMPLEMENTATIONS)('프로젝트 저장소 — $name', ({ setup }) => {
  it('프로젝트를 만들고 유저별로 생성 순서(fractional key 순)로 조회한다', async () => {
    const { projects } = await setup();
    const { project: daily } = await projects.create({ userId: USER_A, name: '일상', color: 'mint' });
    const { project: tooday } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' });
    await projects.create({ userId: USER_B, name: '남의 프로젝트', color: 'gray' });

    expect(await projects.listByUser(USER_A)).toEqual([daily, tooday]);
    expect(await projects.findById({ userId: USER_A, id: tooday.id })).toEqual(tooday);
    expect(await projects.findById({ userId: USER_B, id: tooday.id })).toBeNull();
  });

  it('새 프로젝트는 id 순서와 상관없이 그 유저의 마지막 프로젝트 뒤에 붙는다', async () => {
    const { projects } = await setup();
    const { project: first } = await projects.create({
      userId: USER_A,
      id: 'ffffffff-ffff-7fff-bfff-ffffffffffff',
      name: '먼저',
      color: 'mint',
    });
    const { project: second } = await projects.create({
      userId: USER_A,
      id: '00000000-0000-7000-8000-000000000002',
      name: '나중',
      color: 'blue',
    });
    const { project: third } = await projects.create({
      userId: USER_A,
      id: '00000000-0000-7000-8000-000000000001',
      name: '맨 나중',
      color: 'blue',
    });

    expect(await projects.listByUser(USER_A)).toEqual([first, second, third]);
  });
});
