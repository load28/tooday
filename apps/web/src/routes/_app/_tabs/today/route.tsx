import { createFileRoute } from '@tanstack/react-router';
import { TodayDateNavigationStoreProvider } from '@/features/today/date-navigation-store';
import { TodayScreen } from '@/features/today/today-screen';
import { weekRange } from '@/features/today/week';
import { readToday, useToday } from '@/shared/today';

export const Route = createFileRoute('/_app/_tabs/today')({
  ssr: false,
  loader: async ({ context }) => {
    const openedOn = readToday();
    await context.taskCacheSession.get(context.user.id).preload({ kind: 'range', ...weekRange(openedOn) });
    return { openedOn };
  },
  component: TodayRoute,
});

function TodayRoute() {
  const { openedOn } = Route.useLoaderData();
  const { taskCacheSession, user } = Route.useRouteContext();
  const today = useToday(openedOn, (day) => taskCacheSession.get(user.id).preload({ kind: 'range', ...weekRange(day) }));
  return (
    <TodayDateNavigationStoreProvider>
      <TodayScreen today={today} />
    </TodayDateNavigationStoreProvider>
  );
}
