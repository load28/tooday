import {
  buildDocumentCsp,
  buildDocumentHeaders,
  buildWebSecurityHeaders,
  isValidCspNonce,
} from '../../apps/web/src/app/security-headers.ts';
import { type Fields, fields } from './rendered-manifest.ts';

export const containerLimits: readonly string[] = [
  '--user=1000:1000',
  '--read-only',
  '--tmpfs=/tmp',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
];

export const migrateCommand: readonly string[] = ['bun', 'src/migrate.ts'];

export type Server = { readonly port: number; readonly readyPath: string; readonly stopTimeoutSeconds: number };

export const bffServer: Server = { port: 3002, readyPath: '/ready', stopTimeoutSeconds: 40 };
export const webServer: Server = { port: 3000, readyPath: '/robots.txt', stopTimeoutSeconds: 30 };

type ResponseHead = Pick<Response, 'status' | 'headers'>;

const staticFileHeaders = buildWebSecurityHeaders({ isProduction: true });
const documentHeaders = buildDocumentHeaders({ isProduction: true });

const headErrors = (
  { status, headers }: ResponseHead,
  expectedStatus: number,
  expectedHeaders: Record<string, string>,
): readonly string[] => [
  ...(status === expectedStatus ? [] : [`상태가 ${expectedStatus}이어야 한다(지금: ${status})`]),
  ...Object.entries(expectedHeaders)
    .filter(([name, value]) => headers.get(name) !== value)
    .map(([name, value]) => `${name} 헤더가 ${JSON.stringify(value)}여야 한다(지금: ${JSON.stringify(headers.get(name))})`),
];

const scriptNoncesOf = (html: string): readonly (string | null)[] => {
  const nonces: (string | null)[] = [];
  new HTMLRewriter()
    .on('script', {
      element(script) {
        nonces.push(script.getAttribute('nonce'));
      },
    })
    .transform(html);
  return nonces;
};

const scriptErrors = (nonces: readonly (string | null)[], nonce: string | undefined): readonly string[] => {
  if (nonce === undefined) return [`올바른 nonce를 단 <script>가 없다(<script> ${nonces.length}개)`];
  const others = nonces.filter((value) => value !== nonce);
  return others.length === 0
    ? []
    : [`<script> ${nonces.length}개 가운데 ${others.length}개가 같은 nonce를 달지 않았다(지금: ${JSON.stringify(others)})`];
};

const cspErrors = (csp: string | null, nonce: string | undefined, bffPublicUrl: string): readonly string[] => {
  if (csp === null) return ['Content-Security-Policy 헤더가 없다'];
  if (nonce === undefined) return [];
  const expected = buildDocumentCsp(nonce, bffPublicUrl);
  return csp === expected ? [] : [`Content-Security-Policy 헤더가 ${expected}여야 한다(지금: ${csp})`];
};

export type DocumentCheck = {
  readonly expectedStatus: number;
  readonly response: ResponseHead;
  readonly html: string;
  readonly bffPublicUrl: string;
};

export const documentErrors = ({ expectedStatus, response, html, bffPublicUrl }: DocumentCheck): readonly string[] => {
  const nonces = scriptNoncesOf(html);
  const nonce = nonces.find((value): value is string => value !== null && isValidCspNonce(value));
  return [
    ...headErrors(response, expectedStatus, documentHeaders),
    ...scriptErrors(nonces, nonce),
    ...cspErrors(response.headers.get('Content-Security-Policy'), nonce, bffPublicUrl),
  ];
};

export const staticFileErrors = (response: ResponseHead): readonly string[] => headErrors(response, 200, staticFileHeaders);

export const scriptAndStylePathsOf = (html: string): readonly string[] => {
  const paths = new Set<string>();
  const collect = (attribute: string) => ({
    element(element: HTMLRewriterTypes.Element) {
      const path = element.getAttribute(attribute);
      if (path !== null) paths.add(path);
    },
  });
  new HTMLRewriter()
    .on('script[src]', collect('src'))
    .on('link[rel="modulepreload"]', collect('href'))
    .on('link[rel="stylesheet"]', collect('href'))
    .transform(html);
  return [...paths];
};

const smallestCompressedBytes = 1024;
export const requiredEncodings = ['br', 'gzip'] as const;

export type CompressionCheck = {
  readonly path: string;
  readonly plainBytes: number;
  readonly encoding: (typeof requiredEncodings)[number];
  readonly response: ResponseHead;
};

const compressedFileErrors = ({ path, plainBytes, encoding, response }: CompressionCheck): readonly string[] => {
  const compressionHeaders = { 'Content-Encoding': encoding, Vary: 'Accept-Encoding' };
  const expectedHeaders = {
    ...staticFileHeaders,
    ...(plainBytes >= smallestCompressedBytes ? compressionHeaders : {}),
  };
  return headErrors(response, 200, expectedHeaders).map(
    (error) => `${path}(${plainBytes}바이트)를 ${encoding}로 요청: ${error}`,
  );
};

export const compressionErrors = (checks: readonly CompressionCheck[]): readonly string[] =>
  checks.length === 0 ? ['문서가 부르는 스크립트와 스타일이 없다'] : checks.flatMap(compressedFileErrors);

const killedExitCode = 137;

export const describeExit = (exitCode: unknown): string =>
  `종료 코드 ${String(exitCode)}${exitCode === killedExitCode ? ', SIGKILL로 강제 종료됐다' : ''}`;

export const exitErrors = (exitCode: unknown): readonly string[] =>
  exitCode === 0 ? [] : [`종료 코드가 0이어야 한다(지금: ${describeExit(exitCode)}). 이유는 아래 컨테이너 로그에 있다`];

const jsonLine = (line: string): Fields | undefined => {
  try {
    return fields(JSON.parse(line));
  } catch {
    return undefined;
  }
};

export const routeFailureErrors = (log: string, expectedRouteIds: readonly string[]): readonly string[] => {
  const routeIds = log
    .split('\n')
    .map(jsonLine)
    .filter((record) => record?.message === 'ssr_route_failed')
    .map((record) => record?.failedRouteId);
  return Bun.deepEquals(routeIds, expectedRouteIds)
    ? []
    : [
        `웹 로그의 ssr_route_failed 줄이 ${expectedRouteIds.length}개이고 failedRouteId가 ${JSON.stringify(expectedRouteIds)}이어야 한다` +
          `(지금: ${routeIds.length}개, ${JSON.stringify(routeIds)})`,
      ];
};
