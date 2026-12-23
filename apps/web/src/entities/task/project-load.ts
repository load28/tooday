import type { SyncConfig } from '@tanstack/react-db';
import type { Project } from '@tooday/shared';

type Source = Pick<Parameters<SyncConfig<Project, string>['sync']>[0], 'markReady' | 'fail'>;

interface ProjectLoad {
  source: Source;
  asked: boolean;
}

interface ProjectLoadSource<Answer> {
  carrying(): Promise<unknown> | undefined;
  fetch(): Promise<Answer>;
  install(answer: Answer): Promise<void>;
}

export function createProjectLoad<Answer>({ carrying, fetch, install }: ProjectLoadSource<Answer>) {
  let waiting: ProjectLoad | undefined;

  async function ask(load: ProjectLoad): Promise<void> {
    if (waiting !== load || load.asked) return;
    load.asked = true;
    try {
      const answer = await fetch();
      if (waiting === load) await install(answer);
    } catch (error) {
      if (waiting === load) load.source.fail(error);
    }
  }

  async function askUnlessCarried(load: ProjectLoad): Promise<void> {
    const reads = carrying();
    if (reads) await reads;
    await ask(load);
  }

  return {
    wait(source: Source): void {
      waiting = { source, asked: false };
      void askUnlessCarried(waiting);
    },
    askNow(): void {
      if (waiting) void ask(waiting);
    },
    stop(): void {
      waiting = undefined;
    },
    arriving(): () => void {
      const load = waiting;
      return () => {
        if (!load || waiting !== load) return;
        waiting = undefined;
        load.source.markReady();
      };
    },
  };
}
