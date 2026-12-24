import { appendFileSync } from 'node:fs';
import { expect } from 'vitest';
const real = Math.random;
const V = process.env.RV ?? 'real';
Math.random = () => {
  const stack = new Error().stack ?? '';
  const jitter = /shared\/backoff/.test(stack);
  if (jitter && process.env.REC) appendFileSync(process.env.REC, `${expect.getState().testPath?.split('/src/')[1]} > ${expect.getState().currentTestName}\n`);
  if (V === 'real' || (!jitter && !process.env.ALL)) return real();
  return Number(V);
};
