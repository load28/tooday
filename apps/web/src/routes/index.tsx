import { createFileRoute, redirect } from '@tanstack/react-router';
import { isUserKnownToServer } from '@/routes/-known-user';
import { SessionCheck } from '@/routes/-session-check';
import { SessionUnavailable } from '@/routes/-session-unavailable';
import { resolveSignedInUser } from '@/routes/-signed-in-user';
import type { FileRouteTypes } from '@/routeTree.gen.ts';

export const Route = createFileRoute('/')({
  ssr: isUserKnownToServer,
  beforeLoad: async ({ context }) => {
    context.prefetchSignedInCode();
    const user = await resolveSignedInUser(context);
    const segment = (user ? '/today' : '/login') satisfies FileRouteTypes['to'];
    throw redirect({ to: segment });
  },
  pendingComponent: SessionCheck,
  errorComponent: SessionUnavailable,
});
