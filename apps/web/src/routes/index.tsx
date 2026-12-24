import { createFileRoute, redirect } from '@tanstack/react-router';
import { isUserKnownToServer } from '@/routes/-known-user';
import { SessionCheck } from '@/routes/-session-check';
import type { FileRouteTypes } from '@/routeTree.gen.ts';

export const Route = createFileRoute('/')({
  ssr: isUserKnownToServer,
  beforeLoad: async ({ context }) => {
    context.prefetchSignedInCode();
    const user = await context.auth.resolveUser();
    const segment = (user ? '/today' : '/login') satisfies FileRouteTypes['to'];
    throw redirect({ to: segment });
  },
  pendingComponent: SessionCheck,
});
