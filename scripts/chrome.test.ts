import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type Page, startChrome, waitFor } from './chrome.ts';

const documents: Record<string, string> = {
  '/first': '<p>첫 문서</p>',
  '/replaces-itself': "<script>location.replace('/next')</script>",
  '/next': '<p>다음 문서</p>',
};

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const html = documents[new URL(request.url).pathname];
    if (!html) return new Response(null, { status: 204 });
    return new Response(`<!doctype html>${html}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
});
const chrome = startChrome({ origins: [], hostsOnThisMachine: 'localhost' });
const addressOf = (path: string) => new URL(path, server.url).href;
let page: Page;

beforeAll(async () => {
  page = await chrome.openPage();
}, 30_000);

afterAll(async () => {
  await chrome.close();
  await server.stop(true);
});

test('연 문서가 뜨자마자 스스로 다른 문서를 열어도 연 것으로 보고, 지금 문서를 읽는다 (T377)', async () => {
  await page.open(addressOf('/first'));
  await page.open(addressOf('/replaces-itself'));
  await waitFor(async () => expect(await page.read()).toMatchObject({ path: '/next', text: '다음 문서', errors: [] }));
}, 30_000);

test('문서가 없는 답은 연 것으로 보지 않고, 앞 문서에 남는다', async () => {
  await page.open(addressOf('/first'));
  await expect(page.open(addressOf('/no-document'))).rejects.toThrow('net::ERR_ABORTED');
  expect(await page.read()).toMatchObject({ path: '/first', text: '첫 문서' });
}, 30_000);

test('같은 문서 안의 이동은 연 것으로 보지 않는다', async () => {
  await page.open(addressOf('/first'));
  await expect(page.open(addressOf('/first#a'))).rejects.toThrow('문서를 새로 열지 않았다');
}, 30_000);
