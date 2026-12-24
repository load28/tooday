import { it } from 'bun:test';
import { SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { testDatabase } from '#bff/platform/db/testing';
it('지우기의 비용', async () => {
  const db = await testDatabase(); const userId = crypto.randomUUID();
  await db.insertInto('users').values({ id: userId, email: `${userId}@a.b`, name: 'a', password_hash: 'x', sessions_valid_after: null, signup_key: null }).execute();
  const tasks = new SqlTaskStore(db, 100_000); const input = { userId, projectId: null, title: 'a', date: '2026-07-01', startAt: '09:00', durationMin: 30 };
  for (let round = 0; round < 3; round++) {
    const ids: string[] = []; for (let i = 0; i < 600; i++) ids.push((await tasks.create(input)).id);
    const took: number[] = []; for (const id of ids) { const t = performance.now(); await tasks.remove({ userId, id }); took.push(performance.now() - t); }
    took.sort((a, b) => a - b); console.log(`## 지우기 600번: 중간 ${took[300]!.toFixed(2)}ms, 99% ${took[594]!.toFixed(2)}ms`);
  }
}, 120_000);
