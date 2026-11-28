import { afterAll } from 'bun:test';
import { migrateToLatest } from '@bff/platform/db/migrate';
import { createPgliteDatabase } from '@bff/platform/db/pglite';
import type { DatabaseSchema } from '@bff/platform/db/schema';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';

let shared: Promise<Kysely<DatabaseSchema>> | null = null;

/**
 * 파일 단위로 PGlite를 닫는다. 닫지 않고 끝나면 bun 1.3.x 러너가 실패 0건이어도 exit 99로 끝난다
 * (살아 있는 WASM Postgres 인스턴스가 종료 단계에서 비정상 종료로 잡힘). 이 모듈은 테스트 파일이
 * import할 때 로드되므로 afterAll이 그 파일의 스코프에 등록된다.
 */
afterAll(async () => {
  const pending = shared;
  shared = null;
  if (pending) await (await pending).destroy();
});

/**
 * 테스트 전용 — PGlite 부팅(WASM 초기화)이 수 초라 프로세스당 인스턴스 하나를
 * 공유하고, 테스트 간 격리는 TRUNCATE로 한다.
 */
export async function testDatabase(): Promise<Kysely<DatabaseSchema>> {
  shared ??= (async () => {
    const db = await createPgliteDatabase('memory://');
    await migrateToLatest(db);
    return db;
  })();
  const db = await shared;
  await sql`truncate table tasks, projects, refresh_tokens, users cascade`.execute(db);
  return db;
}
