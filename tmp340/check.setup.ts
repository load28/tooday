import { appendFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';

const record = (when: string) => {
  const { testPath } = expect.getState();
  appendFileSync(process.env.REC as string, `${JSON.stringify({ when, file: testPath?.split('/src/')[1], env: typeof document === 'undefined' ? 'node' : 'jsdom', values: [Math.random(), Math.random()] })}\n`);
};
beforeAll(() => record('beforeAll'));
afterEach(() => record('afterEach'));
afterAll(() => record('afterAll'));
