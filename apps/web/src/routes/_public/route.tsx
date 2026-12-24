import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { useEffect } from 'react';

export const Route = createFileRoute('/_public')({
  beforeLoad: async ({ context }) => {
    const user = await context.auth.resolveUser();
    if (user) {
      throw redirect({ to: '/' });
    }
  },
  component: PublicScreens,
});

function PublicScreens() {
  const { prefetchSignedInCode } = Route.useRouteContext();
  useEffect(prefetchSignedInCode, [prefetchSignedInCode]);
  return <Outlet />;
}
