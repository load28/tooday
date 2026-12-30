import { afterAll, beforeEach, setSystemTime } from 'bun:test';
beforeEach(() => { setSystemTime(new Date(process.env.FAKE_NOW as string)); });
afterAll(() => { console.log('CLOCK', new Date().toString()); });
