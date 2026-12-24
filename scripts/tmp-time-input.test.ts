import { afterAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { startChrome, waitFor } from './chrome.ts';

const repo = join(import.meta.dir, '..');
const variant = process.env.VARIANT;
const stops: (() => Promise<unknown>)[] = [];
afterAll(async () => {
  for (const stop of stops.reverse()) await stop();
}, 30_000);

async function start(command: string[], cwd: string, env: Record<string, string>, readyUrl: string) {
  const server = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH ?? '', ...env }, stdout: 'ignore', stderr: 'inherit' });
  stops.push(() => {
    server.kill();
    return server.exited;
  });
  await waitFor(async () => {
    if (!(await fetch(readyUrl)).ok) throw new Error(readyUrl);
  });
}

test('시각 입력칸', async () => {
  const build = Bun.spawn(['bun', 'run', 'build'], {
    cwd: join(repo, 'apps/web'),
    env: { ...process.env, NODE_ENV: 'production' },
    stdout: 'ignore',
    stderr: 'inherit',
  });
  expect(await build.exited).toBe(0);
  const web = 'http://localhost:4100';
  const api = 'http://localhost:4102';
  await start(
    ['bun', '--no-env-file', 'src/index.ts'],
    join(repo, 'apps/bff'),
    {
      DATABASE_URL: process.env.PG_TEST_URL ?? '',
      REDIS_URL: process.env.REDIS_TEST_URL ?? '',
      BFF_PORT: '4102',
      BFF_ALLOWED_ORIGINS: web,
    },
    `${api}/ready`,
  );
  await start(
    ['node', '.output/server/index.mjs'],
    join(repo, 'apps/web'),
    { PORT: '4100', BFF_PUBLIC_URL: api, BFF_INTERNAL_URL: api },
    `${web}/login`,
  );
  const chrome = startChrome({ origins: [web, api], hostsOnThisMachine: '*.tooday.test' });
  stops.push(chrome.close);
  const page = await chrome.openPage();
  await page.open(`${web}/login`);
  const account = { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '하나' };
  const signup = `fetch('${api}/trpc/auth.signup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '${JSON.stringify(account)}' }).then(({ status }) => status)`;
  await waitFor(async () => expect(await page.evaluate(signup)).toBe(200));

  await page.open(`${web}/tasks/new`);
  await page.type('title', '우유');
  await waitFor(() =>
    page.evaluate(`{
      if (!document.querySelector('[role=dialog] input[type=time]')) {
        [...document.querySelectorAll('button')].find(({ innerText }) => innerText.startsWith('시간')).click();
        throw new Error('시트가 아직 없다');
      }
    }`),
  );
  await Bun.sleep(800);

  const key = async (name: string, code: number, text?: string) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, text });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    await Bun.sleep(150);
  };
  const digit = (value: string) => key(value, value.charCodeAt(0), value);
  const applyButton = `[...document.querySelectorAll('[role=dialog] button')].find(({ innerText }) => innerText.trim() === '변경 적용')`;
  const segments = async () => {
    const { nodes } = (await page.send('Accessibility.getFullAXTree')) as unknown as {
      nodes: { role?: { value: string }; name?: { value: string }; value?: { value: string } }[];
    };
    return nodes
      .filter(({ role }) => role?.value === 'spinbutton')
      .map(({ name, value }) => `${name?.value}=${value?.value}`)
      .join(', ');
  };
  const log = async (step: string) => {
    const state = await page.evaluate(`(() => {
      const input = document.querySelector('[role=dialog] input[type=time]');
      const button = ${applyButton};
      return JSON.stringify({
        value: input?.value,
        badInput: input?.validity.badInput,
        applyDisabled: button?.disabled,
        applyColor: button && getComputedStyle(button).backgroundColor,
        title: document.querySelector('input[name=title]')?.value,
        text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160),
      });
    })()`);
    console.log(`@@ ${variant} | ${step} | ${state} | ${await segments()}`);
  };
  const apply = async () => {
    await page.evaluate(`{ ${applyButton}?.click(); }`);
    await Bun.sleep(800);
  };

  await log('시트를 엶');
  await page.evaluate(`{ document.querySelector('[role=dialog] input[type=time]').focus(); }`);
  await key('Backspace', 8);
  await log('시 칸만 지움');
  await digit('1');
  await digit('0');
  await log('시 칸에 10을 침');
  await page.evaluate(`{ const input = document.querySelector('[role=dialog] input[type=time]'); input.blur(); input.focus(); }`);
  await key('Backspace', 8);
  await log('다시 시 칸을 지움');
  await apply();
  await log('적용을 누름');
  if (await page.evaluate(`Boolean(document.querySelector('[role=dialog] input[type=time]'))`)) {
    await page.evaluate(
      `{ const input = document.querySelector('[role=dialog] input[type=time]'); input.blur(); input.focus(); }`,
    );
    await digit('1');
    await digit('1');
    await log('시 칸에 11을 침');
    await apply();
    await log('적용을 누름');
  }
}, 240_000);
