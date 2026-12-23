import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitShaError, digestError, type RetryPolicy, savePinned } from './pinned-download.ts';

const once: RetryPolicy = { delaysMs: [], timeoutMs: 5_000 };
const fourTimes: RetryPolicy = { delaysMs: [1, 1, 1], timeoutMs: 5_000 };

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
    const saved = await savePinned(
      [
        { ...file, sha256: wrong },
        { ...otherFile, url: closedUrl },
      ],
      once,
    );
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
    const saved = await savePinned([{ ...file, url, output }], once);
    expect(saved).toEqual({ errors: [expect.stringMatching(new RegExp(`^${url}: 받을 수 없다: .`))] });
    expect(readdirSync(outputDir)).not.toContain('cut-off');
  });
});

describe('savePinned의 다시 받기', () => {
  const body = 'pinned';
  const outputDir = mkdtempSync(join(tmpdir(), 'save-pinned-retry-'));
  const output = join(outputDir, 'file');
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    rmSync(output, { force: true });
  });
  afterAll(() => rmSync(outputDir, { recursive: true, force: true }));

  const answering = (answers: readonly (() => Response | Promise<Response>)[]) => {
    let requests = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        const answer = answers[requests] ?? (() => new Response(body));
        requests += 1;
        return answer();
      },
    });
    cleanups.push(() => server.stop(true));
    return { file: { url: server.url.href, sha256: sha256Of(new TextEncoder().encode(body)), output }, requests: () => requests };
  };
  const status = (code: number) => () => new Response('', { status: code });
  const saves = async (saved: Promise<unknown>) => {
    expect(await saved).toEqual({ messages: [expect.stringContaining('저장했다')] });
    expect(readFileSync(output, 'utf8')).toBe(body);
  };

  test.each([408, 429, 500, 502, 503, 504])('HTTP %i는 다시 받아 저장한다', async (code) => {
    const { file, requests } = answering([status(code), status(code)]);
    await saves(savePinned([file], fourTimes));
    expect(requests()).toBe(3);
  });

  test.each([400, 401, 403, 404, 410, 501])('HTTP %i는 한 번만 받고 실패한다', async (code) => {
    const { file, requests } = answering([status(code)]);
    expect(await savePinned([file], fourTimes)).toEqual({ errors: [`${file.url}: HTTP ${code}로 받지 못했다`] });
    expect(requests()).toBe(1);
  });

  test('sha256이 다르면 다음 답이 맞더라도 다시 받지 않는다', async () => {
    const { file, requests } = answering([() => new Response('changed')]);
    expect(await savePinned([file], fourTimes)).toEqual({ errors: [expect.stringContaining('sha256이 정확히')] });
    expect(requests()).toBe(1);
    expect(existsSync(output)).toBe(false);
  });

  test('다시 받은 내용도 sha256을 확인한다', async () => {
    const { file, requests } = answering([status(503), () => new Response('changed')]);
    expect(await savePinned([file], fourTimes)).toEqual({ errors: [expect.stringContaining('sha256이 정확히')] });
    expect(requests()).toBe(2);
    expect(existsSync(output)).toBe(false);
  });

  test('끝까지 받지 못하면 정한 횟수만 받고 마지막 이유로 실패한다', async () => {
    const { file, requests } = answering([status(503), status(502), status(503), status(504), status(200)]);
    expect(await savePinned([file], fourTimes)).toEqual({ errors: [`${file.url}: HTTP 504로 받지 못했다`] });
    expect(requests()).toBe(4);
    expect(existsSync(output)).toBe(false);
  });

  test('답이 오지 않으면 상한에서 끊고 다시 받는다', async () => {
    const { file, requests } = answering([() => new Promise<Response>(() => {})]);
    await saves(savePinned([file], { delaysMs: [1], timeoutMs: 100 }));
    expect(requests()).toBe(2);
  });

  test('본문이 끝나지 않으면 상한에서 끊고 다시 받는다', async () => {
    const stalled = () =>
      new Response(new ReadableStream({ start: (stream) => stream.enqueue(new TextEncoder().encode('pin')) }));
    const { file, requests } = answering([stalled]);
    await saves(savePinned([file], { delaysMs: [1], timeoutMs: 100 }));
    expect(requests()).toBe(2);
  });

  test('연결이 도중에 끊기면 다시 받는다', async () => {
    let connections = 0;
    const listener = Bun.listen({
      hostname: 'localhost',
      port: 0,
      socket: {
        data: (socket) => {
          connections += 1;
          socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\n\r\n${connections === 1 ? 'pin' : body}`);
        },
      },
    });
    cleanups.push(() => listener.stop(true));
    const file = { url: `http://localhost:${listener.port}/`, sha256: sha256Of(new TextEncoder().encode(body)), output };
    await saves(savePinned([file], fourTimes));
    expect(connections).toBe(2);
  });

  test('기본값은 한 번에 30초까지, 2초부터 두 배씩 64초까지 기다려 일곱 번 받고, 다시 받을 때마다 이유를 남긴다', async () => {
    const sleep = spyOn(Bun, 'sleep').mockResolvedValue(undefined);
    const timeout = spyOn(AbortSignal, 'timeout');
    const log = spyOn(console, 'error').mockReturnValue(undefined);
    cleanups.push(() => {
      for (const spy of [sleep, timeout, log]) spy.mockRestore();
    });
    const { file, requests } = answering(Array(7).fill(status(503)));
    const reason = `${file.url}: HTTP 503로 받지 못했다`;
    expect(await savePinned([file])).toEqual({ errors: [reason] });
    expect(requests()).toBe(7);
    expect(timeout.mock.calls).toEqual(Array(7).fill([30_000]));
    expect(sleep.mock.calls).toEqual([[2_000], [4_000], [8_000], [16_000], [32_000], [64_000]]);
    expect(log.mock.calls).toEqual([
      [`2초 뒤에 다시 받는다(남은 횟수 6): ${reason}`],
      [`4초 뒤에 다시 받는다(남은 횟수 5): ${reason}`],
      [`8초 뒤에 다시 받는다(남은 횟수 4): ${reason}`],
      [`16초 뒤에 다시 받는다(남은 횟수 3): ${reason}`],
      [`32초 뒤에 다시 받는다(남은 횟수 2): ${reason}`],
      [`64초 뒤에 다시 받는다(남은 횟수 1): ${reason}`],
    ]);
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
