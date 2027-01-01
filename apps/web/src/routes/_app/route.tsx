import { createFileRoute, redirect } from '@tanstack/react-router';
import { AuthenticatedApp } from '@/routes/_app/-signed-in';
import { isUserKnownToServer } from '@/routes/-known-user';
import { SessionCheck } from '@/routes/-session-check';
import { SessionUnavailable } from '@/routes/-session-unavailable';
import { resolveSignedInUser } from '@/routes/-signed-in-user';

export const Route = createFileRoute('/_app')({
  ssr: isUserKnownToServer,
  beforeLoad: async ({ context, abortController: { signal } }) => {
    const user = await resolveSignedInUser(context);
    if (!user) {
      await context.endSession();
      throw redirect({ to: '/login' });
    }
    await context.loadSignedInCode(signal);
    await context.auth.sessionView().preload();
    signal.throwIfAborted();
    if (context.taskCacheSession.userId && context.taskCacheSession.userId !== user.id) await context.endSession();
    context.taskCacheSession.get(user.id);
    return { user };
  },
  pendingComponent: SessionCheck,
  pendingMinMs: 0,
  errorComponent: SessionUnavailable,
  component: AuthenticatedApp,
});
