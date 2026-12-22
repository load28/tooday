import { describe, expect, it } from 'bun:test';
import { withAuditEvent } from '#bff/platform/db/audit';
import { storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { newId } from '#bff/platform/ids';

describe('withAuditEvent', () => {
  it('먼저 시작했어도 나중에 바꾼 쪽이 나중에 일어난 것으로 기록된다', async () => {
    const db = await testDatabase();
    const userId = newId();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const startedFirst = withAuditEvent(db, { event: 'auth_logout_all', userId, requestId: 'changed-second' }, async () => {
      started.resolve();
      await resume.promise;
      return true;
    });
    await started.promise;
    await withAuditEvent(db, { event: 'auth_password_changed', userId, requestId: 'changed-first' }, async () => true);
    resume.resolve();
    await startedFirst;

    expect((await storedAuditEvents(db)).map((row) => row.requestId)).toEqual(['changed-first', 'changed-second']);
  });
});
