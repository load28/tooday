p='apps/web/src/features/tasks/task-detail-screen.test.tsx'; s=open(p).read()
a="""        answers.shift()?.(error);
        await settled();
"""
assert s.count(a)==1
s=s.replace(a,a+"        await settled();\n")
s+="""
describe('리뷰가 더한 것', () => {
  it('저장하는 동안 비우고 나가면 저장 중인 제목이 다시 보인다', async () => {
    const { patches, answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit('');
    await leave();
    expect(field().value).toBe(OURS);
    await answer();
    expect(patches).toEqual([{ title: OURS }]);
  });
  it('Escape를 누른 뒤 다른 기기가 바꾼 제목이 보인다', async () => {
    const { changeElsewhere } = await openDetail();
    edit(OURS);
    fireEvent.keyDown(field(), { key: 'Escape' });
    await changeElsewhere({ title: THEIRS });
    expect(field().value).toBe(THEIRS);
  });
  it('칸을 비우면 비어 보인다', async () => {
    await openDetail();
    edit('');
    expect(field().value).toBe('');
  });
  it('저장이 끝날 때 쓰고 있던 끝의 빈칸이 남는다', async () => {
    const { answer } = await openDetail({ slow: true });
    edit(OURS);
    await leave();
    edit(`${OURS} `);
    await answer();
    expect(field().value).toBe(`${OURS} `);
  });
});
"""
open(p,'w').write(s)
