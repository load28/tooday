import { appendFileSync } from 'node:fs';
import { it } from 'vitest';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
it('순서', async () => {
  const { transport } = createOnlineOnlyTransport();
  const projects = ['c', 'a', 'b'].map((id) => ({ id, name: id, color: 'blue' as const }));
  transport.snapshot = async () => ({ tasks: [task], projects, cursor: 1 });
  transport.summaries = async () => ({ projects: projects.map((p) => ({ ...p, totalCount: 0, doneCount: 0 })) });
  const data = createTaskServerCache('u1', transport);
  await data.preload({ kind: 'projects' }); await data.preloadSummaries();
  appendFileSync('/tmp/out.txt', `projects ${[...data.projectView().values()].map((p) => p.id)} toArray ${data.projectView().toArray.map((p) => p.id)} summary ${data.summaryView().toArray.map((p) => p.id)}\n`);
});
