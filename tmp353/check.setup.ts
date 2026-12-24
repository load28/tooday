import { appendFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll } from 'vitest';

const record = () => appendFileSync('/tmp/seen', `${Math.random()} ${Math.random()}\n`);
beforeAll(record);
afterEach(record);
afterAll(record);
