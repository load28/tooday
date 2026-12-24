import { createFileRoute } from '@tanstack/react-router';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';

export const Route = createFileRoute('/_app/tasks/new')({
  // 프로젝트 선택지를 미리 채워 첫 렌더에서 suspend 하지 않는다.
  loader: ({ context }) => context.taskCacheSession.get(context.user.id).preload({ kind: 'projects' }),
  component: NewTaskRoute,
});

function NewTaskRoute() {
  // tasks ↔ projects feature 조립은 라우트(배선 층)가 담당한다 — feature 간 직접 import 금지
  return (
    <NewTaskSheetStoreProvider>
      <NewTaskScreen renderNewProjectSheet={(props) => <NewProjectSheet {...props} />} />
    </NewTaskSheetStoreProvider>
  );
}
