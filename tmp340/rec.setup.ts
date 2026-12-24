import { appendFileSync } from 'node:fs';
import { expect } from 'vitest';

const real = Math.random;
const value = process.env.RV;
Math.random = () => {
  const stack = new Error().stack ?? '';
  const jitter = /shared\/backoff/.test(stack);
  const { testPath, currentTestName } = expect.getState();
  const caller = stack.split('\n').slice(2, 3).join('').trim().replace(/^.*node_modules\//, '').replace(/:\d+:\d+\)?$/, '');
  appendFileSync(process.env.REC as string, `${JSON.stringify({ jitter, test: `${testPath?.split('/src/')[1]} > ${currentTestName}`, caller })}\n`);
  return value === undefined ? real() : Number(value);
};
