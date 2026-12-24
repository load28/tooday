import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { SyncErrorNotice } from '@/features/sync/sync-error-notice';
import { isUserKnownToServer } from '@/routes/-known-user';
import { SessionCheck } from '@/routes/-session-check';

export const Route = createFileRoute('/_app')({
  ssr: isUserKnownToServer,
  beforeLoad: async ({ context }) => {
    const user = await context.auth.resolveUser();
    if (!user) {
      await context.endSession();
      throw redirect({ to: '/login' });
    }
    if (context.taskCacheSession.userId && context.taskCacheSession.userId !== user.id) await context.endSession();
    context.taskCacheSession.get(user.id);
    return { user };
  },
  pendingComponent: SessionCheck,
  pendingMinMs: 0,
  component: AuthenticatedApp,
});

function AuthenticatedApp() {
  const { user, taskCacheSession } = Route.useRouteContext();
  return (
    <TaskServerCacheProvider cache={taskCacheSession.get(user.id)}>
      <Outlet />
      <SyncErrorNotice />
    </TaskServerCacheProvider>
  );
}
