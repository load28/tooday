import type { SyncConfig } from '@tanstack/react-db';
import type { Project } from '@tooday/shared';

type Source = Pick<Parameters<SyncConfig<Project, string>['sync']>[0], 'markReady' | 'fail'>;

interface ProjectLoad {
  source: Source;
  carriers: Set<Promise<void>>;
  asked: boolean;
}

interface ProjectLoadSource<Answer> {
  fetch(): Promise<Answer>;
  install(answer: Answer): Promise<void>;
}

export function createProjectLoad<Answer>({ fetch, install }: ProjectLoadSource<Answer>) {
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

  async function askUnlessCarriedBy(load: ProjectLoad, carrier: Promise<void>): Promise<void> {
    load.carriers.add(carrier);
    await Promise.allSettled([carrier]);
    load.carriers.delete(carrier);
    if (load.carriers.size === 0) await ask(load);
  }

  return {
    wait(source: Source): void {
      const endOfTurn = Promise.resolve();
      waiting = { source, carriers: new Set(), asked: false };
      void askUnlessCarriedBy(waiting, endOfTurn);
    },
    carriedBy(opening: Promise<void>): void {
      if (waiting) void askUnlessCarriedBy(waiting, opening);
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
