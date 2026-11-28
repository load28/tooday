import { createFileRoute } from '@tanstack/react-router';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';

export const Route = createFileRoute('/_app/_tabs/insights')({
  // 기준 시각을 loader로 고정해 SSR과 하이드레이션이 같은 오늘을 쓰게 한다.
  // 프로젝트 원본을 미리 열어 두면 화면이 떠 있는 동안 델타 동기화가 켜져 인사이트가 최신으로 유지된다.
  // 인사이트 자체는 서버 집계라 화면의 Query가 불러온다(SSR 직렬화 없음, 로딩 상태는 InsightsView가 그린다).
  loader: async ({ context }) => {
    const now = Date.now();
    await context.taskCacheSession.get(context.user.id).preload({ kind: 'projects' });
    return { now };
  },
  component: InsightsRoute,
});

function InsightsRoute() {
  const { now } = Route.useLoaderData();
  return (
    <InsightsScreenStoreProvider>
      <InsightsScreen now={now} />
    </InsightsScreenStoreProvider>
  );
}
