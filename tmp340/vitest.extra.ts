import { mergeConfig } from 'vitest/config';
import base from '/home/runner/work/tooday/tooday/apps/web/vite.config';

export default (env: never) =>
  mergeConfig((base as unknown as (e: never) => object)(env), { test: { setupFiles: [process.env.EXTRA as string] } });
