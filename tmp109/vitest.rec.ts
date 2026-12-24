import { mergeConfig } from 'vitest/config';
import base from './vite.config';
export default (env: never) => mergeConfig((base as unknown as (e: never) => object)(env), { test: { setupFiles: ['/home/runner/work/tooday/tooday/apps/web/rec.setup.ts'] } });
