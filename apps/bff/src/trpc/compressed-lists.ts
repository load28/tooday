import { TRPC_ENDPOINT } from '@tooday/shared';
import type { AppRouter } from '#bff/trpc/router';

type TaskProcedure = Extract<keyof AppRouter['_def']['record']['task'], string>;

const GROWING_LISTS = ['snapshot', 'range', 'changes', 'project', 'projects'] as const satisfies readonly TaskProcedure[];

export type CompressedList = (typeof GROWING_LISTS)[number];

export const COMPRESSED_LIST_PATHS = GROWING_LISTS.map((name) => `${TRPC_ENDPOINT}/task.${name}`);
