import { getRouteApi, Outlet } from '@tanstack/react-router';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { SyncErrorNotice } from '@/features/sync/sync-error-notice';

export { createSessionView } from '@/entities/auth/session-view';
export { createTaskServerCache } from '@/entities/task/server-cache';

const route = getRouteApi('/_app');

export function AuthenticatedApp() {
  const { user, taskCacheSession } = route.useRouteContext();
  return (
    <TaskServerCacheProvider cache={taskCacheSession.get(user.id)}>
      <Outlet />
      <SyncErrorNotice />
    </TaskServerCacheProvider>
  );
}
