import { afterAll, describe, expect, test } from 'bun:test';
import { commitShaError, digestError, downloadPinned } from './pinned-download.ts';

const sha256Of = (content: Uint8Array): string => new Bun.CryptoHasher('sha256').update(content).digest('hex');

describe('digestError', () => {
  const content = new TextEncoder().encode('{"openapi":"3.0.0"}\n');
  const digest = sha256Of(content);
  const mismatch = (expected: string) => `sha256이 정확히 ${expected}이어야 한다(지금: ${digest})`;

  test('정확히 같으면 통과', () => {
    expect(digestError(digest, content)).toBeUndefined();
  });

  test.each([
    ['대문자 hex', digest.toUpperCase()],
    ['앞 공백', ` ${digest}`],
    ['끝 공백', `${digest} `],
    ['한 글자 다름', `${digest.slice(0, -1)}${digest.endsWith('0') ? '1' : '0'}`],
    ['빈 문자열', ''],
  ])('%s는 오류', (_, expected) => {
    expect(digestError(expected, content)).toBe(mismatch(expected));
  });

  test('내용이 한 바이트 달라도 오류', () => {
    expect(digestError(digest, new TextEncoder().encode('{"openapi":"3.0.1"}\n'))).toStartWith('sha256이 정확히');
  });
});

describe('downloadPinned', () => {
  const body = new TextEncoder().encode('|===\n|`1.33`\n|===\n');
  const server = Bun.serve({
    port: 0,
    fetch: (request) => (new URL(request.url).pathname === '/file' ? new Response(body) : new Response('없음', { status: 404 })),
  });
  afterAll(() => server.stop(true));
  const url = (path: string): string => new URL(path, server.url).href;

  test('sha256이 같으면 받은 바이트를 그대로 준다', async () => {
    expect(await downloadPinned({ url: url('/file'), sha256: sha256Of(body) })).toEqual({ content: body });
  });

  test('sha256이 다르면 오류', async () => {
    const expected = '0'.repeat(64);
    expect(await downloadPinned({ url: url('/file'), sha256: expected })).toEqual({
      error: `${url('/file')}: sha256이 정확히 ${expected}이어야 한다(지금: ${sha256Of(body)}) — 고정한 원문과 다른 파일은 쓰지 않는다`,
    });
  });

  test('HTTP 오류 상태면 본문 sha256이 같아도 오류', async () => {
    const missing = new TextEncoder().encode('없음');
    expect(await downloadPinned({ url: url('/missing'), sha256: sha256Of(missing) })).toEqual({
      error: `${url('/missing')}: HTTP 404로 받지 못했다`,
    });
  });

  test('연결할 수 없으면 오류', async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response(body) });
    const closedUrl = new URL('/file', closed.url).href;
    await closed.stop(true);
    const download = await downloadPinned({ url: closedUrl, sha256: sha256Of(body) });
    expect('error' in download && download.error).toStartWith(`${closedUrl}: 받을 수 없다: `);
  });
});

describe('commitShaError', () => {
  test('소문자 hex 40자는 통과', () => {
    expect(commitShaError('c61503c21e927d3fd9152f329cdc932a0e5c810d')).toBeUndefined();
  });

  test.each([
    ['39자', 'c61503c21e927d3fd9152f329cdc932a0e5c810'],
    ['41자', 'c61503c21e927d3fd9152f329cdc932a0e5c810d0'],
    ['대문자', 'C61503C21E927D3FD9152F329CDC932A0E5C810D'],
    ['짧은 SHA', 'c61503c'],
    ['브랜치 이름', 'master'],
    ['앞 공백', ' c61503c21e927d3fd9152f329cdc932a0e5c810d'],
    ['끝 공백', 'c61503c21e927d3fd9152f329cdc932a0e5c810d '],
    ['빈 문자열', ''],
  ])('%s는 오류', (_, commit) => {
    expect(commitShaError(commit)).toBe(`commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)})`);
  });
});
