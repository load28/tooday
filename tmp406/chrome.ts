import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RECORD_SEEN_TEXTS = `
  window.seenTexts = [];
  (function record() {
    const text = document.body?.innerText.replace(/\\s+/g, ' ').trim() ?? '';
    if (text !== window.seenTexts.at(-1)) window.seenTexts.push(text);
    requestAnimationFrame(record);
  })();
`;

const READ_SCREEN = `({
  path: location.pathname,
  text: document.body?.innerText ?? '',
  seen: window.seenTexts,
})`;

const TAKES_INPUT = `((element) => Object.keys(element).some((key) => key.startsWith('__reactProps')))`;

interface Message {
  id?: number;
  method?: string;
  params?: { frame?: { parentId?: string; loaderId: string }; exceptionDetails?: ExceptionDetails };
  error?: { message: string };
  result?: {
    loaderId?: string;
    errorText?: string;
    result?: { value?: unknown };
    exceptionDetails?: ExceptionDetails;
    cookies?: { name: string }[];
  };
}

interface ExceptionDetails {
  text: string;
  exception?: { description?: string };
}

export interface ScreenRecord {
  path: string;
  text: string;
  seen: string[];
  errors: string[];
}

export interface ChromeOptions {
  origins: readonly string[];
  hostsOnThisMachine: string;
}

const describeException = ({ text, exception }: ExceptionDetails): string => exception?.description ?? text;

export function startChrome({ origins, hostsOnThisMachine }: ChromeOptions) {
  const profile = mkdtempSync(join(tmpdir(), 'chrome-'));
  const chrome = Bun.spawn(
    [
      'google-chrome',
      '--headless=new',
      '--no-sandbox',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--host-resolver-rules=MAP ${hostsOnThisMachine} 127.0.0.1`,
      `--unsafely-treat-insecure-origin-as-secure=${origins.join(',')}`,
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  return {
    async openPage() {
      const port = await waitFor(async () => {
        const [first] = (await Bun.file(join(profile, 'DevToolsActivePort')).text()).split('\n');
        return first;
      });
      const answer = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      const { webSocketDebuggerUrl } = (await answer.json()) as { webSocketDebuggerUrl: string };
      return connectPage(webSocketDebuggerUrl);
    },
    async close() {
      chrome.kill();
      await chrome.exited;
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

export type Page = Awaited<ReturnType<typeof connectPage>>;

async function connectPage(url: string) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let lastId = 0;
  const shownLoaderIds = new Set<string>();
  let errors: string[] = [];
  let traces: any[] = []; const cast: string[] = []; let traced: (() => void) | undefined;
  const waiting = new Map<number, (message: Message) => void>();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data)) as Message;
    const { id, method, params } = message;
    if (id !== undefined) waiting.get(id)?.(message);
    if (method === 'Tracing.dataCollected') traces.push(...(params as any).value.filter((e: any) => ['PipelineReporter', 'DrawFrame', 'FrameSequenceTrackerV3'].includes(e.name)));
    if (method === 'Page.screencastFrame') { cast.push((params as any).data); socket.send(JSON.stringify({ id: (lastId += 1), method: 'Page.screencastFrameAck', params: { sessionId: (params as any).sessionId } })); }
    if (method === 'Tracing.tracingComplete') traced?.();
    if (method === 'Page.frameNavigated' && params?.frame && !params.frame.parentId) shownLoaderIds.add(params.frame.loaderId);
    if (method === 'Runtime.exceptionThrown' && params?.exceptionDetails) errors.push(describeException(params.exceptionDetails));
  });
  socket.addEventListener('close', () => {
    for (const answer of waiting.values()) answer({ error: { message: 'Chrome과 연결이 끊겼다' } });
  });

  async function send(method: string, params: object = {}): Promise<NonNullable<Message['result']>> {
    lastId += 1;
    const id = lastId;
    const answered = new Promise<Message>((resolve) => waiting.set(id, resolve));
    socket.send(JSON.stringify({ id, method, params }));
    const { error, result } = await answered;
    waiting.delete(id);
    if (error || !result) throw new Error(`${method}: ${error?.message}`);
    return result;
  }

  async function evaluate(expression: string): Promise<unknown> {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(describeException(exceptionDetails));
    return result?.value;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  return {
    evaluate,
    send,
    cast,
    async trace(work: () => Promise<unknown>) { traces = []; await send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['cc', 'benchmark', 'disabled-by-default-devtools.timeline.frame'] } }); await work(); const done = new Promise<void>((r) => { traced = r; }); await send('Tracing.end'); await done; return traces; },
    async open(address: string) {
      errors = [];
      const { loaderId, errorText } = await send('Page.navigate', { url: address });
      if (errorText) throw new Error(`${address}: ${errorText}`);
      if (!loaderId) throw new Error(`${address}: 문서를 새로 열지 않았다`);
      await waitFor(async () => {
        if (!shownLoaderIds.has(loaderId)) throw new Error(`${address}: 새 문서로 바뀌지 않았다`);
      });
    },
    async read(): Promise<ScreenRecord> {
      return { ...((await evaluate(READ_SCREEN)) as Omit<ScreenRecord, 'errors'>), errors };
    },
    setTimeZone: (timezoneId: string) => send('Emulation.setTimezoneOverride', { timezoneId }),
    back: () => evaluate('{ setTimeout(() => history.back()); }'),
    async whileBlocked(paths: readonly string[], run: () => Promise<void>) {
      await send('Network.enable');
      await send('Network.setBlockedURLs', { urls: paths.map((path) => `*${path}`) });
      try {
        await run();
      } finally {
        await send('Network.setBlockedURLs', { urls: [] });
      }
    },
    deleteCookie: (name: string, address: string) => send('Network.deleteCookies', { name, url: address }),
    async cookieNames(address: string) {
      const { cookies = [] } = await send('Network.getCookies', { urls: [address] });
      return cookies.map(({ name }) => name);
    },
    type: (name: string, text: string) =>
      waitFor(() =>
        evaluate(`{
          const input = document.querySelector('input[name="${name}"]');
          if (!${TAKES_INPUT}(input)) throw new Error('${name} 칸이 아직 입력을 받지 않는다');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }`),
      ),
    press: (label: string, { rightAfter = 'undefined' }: { rightAfter?: string } = {}) =>
      waitFor(() =>
        evaluate(`(async () => {
          const label = ${JSON.stringify(label)};
          const button = [...document.querySelectorAll('button')].find(({ innerText }) => innerText.trim() === label);
          if (!button || button.disabled || !${TAKES_INPUT}(button)) throw new Error(label + ' 단추를 누를 수 없다');
          const result = await ${rightAfter};
          button.click();
          return result;
        })()`),
      ),
  };
}

export async function waitFor<T>(read: () => Promise<T>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await Bun.sleep(50);
    }
  }
}
