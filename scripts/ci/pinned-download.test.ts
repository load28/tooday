import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitShaError, digestError, savePinned } from './pinned-download.ts';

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

describe('savePinned', () => {
  const body = new TextEncoder().encode('|===\n|`1.33`\n|===\n');
  const other = new TextEncoder().encode('| Release |\n');
  const missing = new TextEncoder().encode('없음');
  const bodies: Record<string, Uint8Array<ArrayBuffer>> = { '/file': body, '/other': other };
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      const content = bodies[new URL(request.url).pathname];
      return content === undefined ? new Response(missing, { status: 404 }) : new Response(content);
    },
  });
  const outputDir = mkdtempSync(join(tmpdir(), 'save-pinned-'));
  afterAll(() => {
    server.stop(true);
    rmSync(outputDir, { recursive: true, force: true });
  });
  beforeEach(() => {
    for (const name of readdirSync(outputDir)) rmSync(join(outputDir, name));
  });
  const url = (path: string): string => new URL(path, server.url).href;
  const output = (name: string): string => join(outputDir, name);
  const file = { url: url('/file'), sha256: sha256Of(body), output: output('file') };
  const otherFile = { url: url('/other'), sha256: sha256Of(other), output: output('other') };
  const wrong = '0'.repeat(64);

  test('모두 고정한 원문이면 받은 바이트를 각 경로에 그대로 저장하고 파일마다 한 줄을 준다', async () => {
    expect(await savePinned([file, otherFile])).toEqual({
      messages: [
        `${file.url}: sha256 ${file.sha256}이 일치하는 ${body.length}바이트를 ${file.output}에 저장했다`,
        `${otherFile.url}: sha256 ${otherFile.sha256}이 일치하는 ${other.length}바이트를 ${otherFile.output}에 저장했다`,
      ],
    });
    expect([readFileSync(file.output), readFileSync(otherFile.output)]).toEqual([Buffer.from(body), Buffer.from(other)]);
  });

  test.each([
    ['앞', [{ ...file, sha256: wrong }, otherFile], file],
    ['뒤', [file, { ...otherFile, sha256: wrong }], otherFile],
  ])('%s 파일의 sha256만 다르면 오류이고 맞는 파일도 저장하지 않는다', async (_, files, changed) => {
    expect(await savePinned(files)).toEqual({
      errors: [
        `${changed.url}: sha256이 정확히 ${wrong}이어야 한다(지금: ${changed.sha256}) — 고정한 원문과 다른 파일은 쓰지 않는다`,
      ],
    });
    expect(readdirSync(outputDir)).toEqual([]);
  });

  test('HTTP 오류 상태면 본문 sha256이 같아도 오류이고 저장하지 않는다', async () => {
    const target = { ...file, url: url('/missing'), sha256: sha256Of(missing) };
    expect(await savePinned([target])).toEqual({ errors: [`${target.url}: HTTP 404로 받지 못했다`] });
    expect(readdirSync(outputDir)).toEqual([]);
  });

  test('sha256이 다른 파일과 연결할 수 없는 파일의 오류를 받은 순서가 아니라 준 순서대로 모두 준다', async () => {
    const closed = Bun.serve({ port: 0, fetch: () => new Response(body) });
    const closedUrl = new URL('/file', closed.url).href;
    await closed.stop(true);
    const saved = await savePinned([
      { ...file, sha256: wrong },
      { ...otherFile, url: closedUrl },
    ]);
    const errors = 'errors' in saved ? saved.errors : [];
    expect(errors).toHaveLength(2);
    expect(errors[0]).toStartWith(`${file.url}: sha256이 정확히 ${wrong}`);
    expect(errors[1]).toStartWith(`${closedUrl}: 받을 수 없다: `);
    expect(readdirSync(outputDir)).toEqual([]);
  });
});

describe('savePinned의 요청과 끊긴 응답', () => {
  const body = 'accept';
  const accepts: (string | null)[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: ({ headers }) => {
      accepts.push(headers.get('accept'));
      return new Response(body);
    },
  });
  const cutOff = Bun.listen({
    hostname: 'localhost',
    port: 0,
    socket: {
      data: (socket) => {
        socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length + 1}\r\n\r\n${body}`);
      },
    },
  });
  const outputDir = mkdtempSync(join(tmpdir(), 'save-pinned-request-'));
  afterAll(() => {
    server.stop(true);
    cutOff.stop(true);
    rmSync(outputDir, { recursive: true, force: true });
  });
  const file = { url: server.url.href, sha256: sha256Of(new TextEncoder().encode(body)), output: join(outputDir, 'file') };

  test('accept를 준 파일만 그 형식을 요청하고, 주지 않으면 형식을 가리지 않는다', async () => {
    await savePinned([file]);
    await savePinned([{ ...file, accept: 'application/json' }]);
    expect(accepts).toEqual(['*/*', 'application/json']);
  });

  test('본문을 받는 도중 연결이 끊기면 받을 수 없다는 오류이고 저장하지 않는다', async () => {
    const url = `http://localhost:${cutOff.port}/`;
    const output = join(outputDir, 'cut-off');
    const saved = await savePinned([{ ...file, url, output }]);
    expect(saved).toEqual({ errors: [expect.stringMatching(new RegExp(`^${url}: 받을 수 없다: .`))] });
    expect(readdirSync(outputDir)).not.toContain('cut-off');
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
