import { createFileRoute } from '@tanstack/react-router';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider, useInsightsScreenStore } from '@/features/insights/insights-screen-store';
import { readToday, useToday } from '@/shared/today';

export const Route = createFileRoute('/_app/_tabs/insights')({
  ssr: false,
  // 프로젝트 원본을 미리 열어 두면 화면이 떠 있는 동안 델타 동기화가 켜져 인사이트가 최신으로 유지된다.
  // 인사이트 자체는 서버 집계라 화면의 Query가 불러온다(로딩 상태는 InsightsView가 그린다).
  loader: async ({ context }) => {
    await context.taskCacheSession.get(context.user.id).preload({ kind: 'projects' });
    return { openedOn: readToday() };
  },
  component: InsightsRoute,
});

function InsightsRoute() {
  return (
    <InsightsScreenStoreProvider>
      <InsightsOfToday />
    </InsightsScreenStoreProvider>
  );
}

function InsightsOfToday() {
  const { openedOn } = Route.useLoaderData();
  const { taskCacheSession, user } = Route.useRouteContext();
  const { periodAtom } = useInsightsScreenStore();
  const today = useToday(openedOn, (day) =>
    taskCacheSession.get(user.id).insights.preload({ today: day, days: periodAtom.get() }),
  );
  return <InsightsScreen today={today} />;
}
