import type { TaskHydration } from '@/entities/task/hydration';
import type { TaskTransport } from '@/entities/task/ports';
import type { createTaskServerCache, TaskServerCache } from '@/entities/task/server-cache';

/** 브라우저 router 또는 SSR 요청 하나가 소유한다. 모듈 전역 사용자 레지스트리는 두지 않는다. */
export function createTaskCacheSession(transportFor: (userId: string) => TaskTransport, realtime: boolean) {
  let createCache: typeof createTaskServerCache | undefined;
  let current: TaskServerCache | undefined;
  function open(userId: string, initial?: TaskHydration): TaskServerCache {
    if (!createCache) throw new Error('업무 캐시의 코드를 받은 뒤에 엽니다.');
    return createCache(userId, transportFor(userId), { initial, realtime });
  }
  return {
    provideCache(create: typeof createTaskServerCache) {
      createCache = create;
    },
    get userId() {
      return current?.userId;
    },
    get(userId: string): TaskServerCache {
      if (current?.userId !== userId) {
        const previous = current;
        current = open(userId);
        // dispose는 첫 await 전에 abort하므로 이전 응답이 새 세션으로 들어오지 않는다.
        void previous?.dispose().catch(() => {});
      }
      return current;
    },
    hydrate(initial: TaskHydration) {
      if (current) throw new Error('Task 세션의 초기 복원은 한 번만 수행합니다.');
      current = open(initial.userId, initial);
    },
    dehydrate() {
      return current?.dehydrate() ?? null;
    },
    async clear() {
      const previous = current;
      current = undefined;
      await previous?.dispose();
    },
  };
}
export type TaskCacheSession = ReturnType<typeof createTaskCacheSession>;
