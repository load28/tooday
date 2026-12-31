import { randomBytes } from 'node:crypto';
import {
  bffServer,
  type CompressionCheck,
  compressionErrors,
  containerLimits,
  describeExit,
  documentErrors,
  exitErrors,
  migrateCommand,
  requiredEncodings,
  routeFailureErrors,
  type Server,
  scriptAndStylePathsOf,
  staticFileErrors,
  webServer,
} from './production-images.ts';
import { type Fields, fields } from './rendered-manifest.ts';

const dockerTimeoutMs = 60_000;
const requestTimeoutMs = 10_000;
const readyTimeoutMs = 60_000;
const readyPollMs = 500;
const label = 'tooday-production-image-check';
const bffPublicUrl = 'https://api.example.com';
const apiHost = new URL(bffPublicUrl).host;

type Env = Readonly<Record<string, string>>;
type Container = {
  readonly name: string;
  readonly image: string;
  readonly env: Env;
  readonly command?: readonly string[];
};
type Outcome = { readonly saw: string; readonly errors: readonly string[] };
type Stage = { readonly name: string; readonly run: () => Outcome | Promise<Outcome> };

const printErrors = (errors: readonly string[]): void => {
  for (const error of errors) console.log(`::error::${error.trim().replaceAll('\n', ' ')}`);
};

const fail: (message: string) => never = (message) => {
  printErrors([message]);
  process.exit(1);
};

const docker = (args: readonly string[], env: Env = {}): { readonly stdout: string; readonly stderr: string } => {
  const result = Bun.spawnSync(['docker', ...args], { env: { ...process.env, ...env }, timeout: dockerTimeoutMs });
  const stdout = result.stdout.toString();
  const stderr = result.stderr.toString();
  if (!result.success) throw new Error(`docker ${args[0]}이 실패했다(종료 코드 ${result.exitCode}): ${stderr}`);
  return { stdout, stderr };
};

const start = ({ name, image, env, command = [] }: Container): void => {
  const names = Object.keys(env).flatMap((variable) => ['--env', variable]);
  const options = ['--detach', '--name', name, '--label', label, '--pull', 'never', '--network', 'host'];
  docker(['run', ...options, ...containerLimits, ...names, image, ...command], env);
};

const stateOf = (name: string): Fields =>
  fields(JSON.parse(docker(['inspect', '--format', '{{json .State}}', name]).stdout)) ?? {};

const stop = (name: string, { stopTimeoutSeconds }: Server): unknown => {
  docker(['stop', '--timeout', String(stopTimeoutSeconds), name]);
  return stateOf(name).ExitCode;
};

const urlOf = ({ port }: Server, path = ''): string => `http://127.0.0.1:${port}${path}`;

const ask = (url: string, headers: Env = {}) =>
  fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(requestTimeoutMs) });

const waitUntilReady = async (name: string, server: Server): Promise<Response> => {
  const url = urlOf(server, server.readyPath);
  const deadline = Date.now() + readyTimeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    const response = await ask(url).catch((error: Error) => error);
    if (response instanceof Response && response.status === 200) return response;
    last = response instanceof Response ? `HTTP ${response.status}` : response.message;
    const { Running, ExitCode } = stateOf(name);
    if (Running !== true) {
      throw new Error(`${url}: 200을 받기 전에 컨테이너가 끝났다(${describeExit(ExitCode)}). 이유는 아래 컨테이너 로그에 있다`);
    }
    await Bun.sleep(readyPollMs);
  }
  throw new Error(`${url}: ${readyTimeoutMs / 1000}초 안에 200을 받지 못했다(마지막: ${last})`);
};

const openLogin = async (expectedStatus: number, headers?: Env): Promise<Outcome> => {
  const response = await ask(urlOf(webServer, '/login'), headers);
  const html = await response.text();
  return {
    saw: `HTTP ${response.status}, 보안 헤더와 nonce CSP가 소스와 같다`,
    errors: documentErrors({ expectedStatus, response, html, bffPublicUrl }),
  };
};

const askCompressed = (path: string, encoding: string) =>
  fetch(urlOf(webServer, path), {
    headers: { 'Accept-Encoding': encoding },
    decompress: false,
    signal: AbortSignal.timeout(requestTimeoutMs),
  });

const compressionChecksOf = async (path: string): Promise<readonly CompressionCheck[]> => {
  const plainBytes = (await (await askCompressed(path, 'identity')).bytes()).length;
  return Promise.all(
    requiredEncodings.map(async (encoding) => ({
      path,
      plainBytes,
      encoding,
      response: await askCompressed(path, encoding),
    })),
  );
};

const openScriptsAndStyles = async (): Promise<Outcome> => {
  const html = await (await ask(urlOf(webServer, '/login'))).text();
  const paths = scriptAndStylePathsOf(html);
  const checks = (await Promise.all(paths.map(compressionChecksOf))).flat();
  return {
    saw: `파일 ${paths.length}개, 1KB 이상은 모두 ${requiredEncodings.join('과 ')}로 온다`,
    errors: compressionErrors(checks),
  };
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const errorsInOrder = async (stages: readonly Stage[]): Promise<readonly string[]> => {
  for (const [index, { name, run }] of stages.entries()) {
    const title = `${index + 1}. ${name}`;
    try {
      const { saw, errors } = await run();
      if (errors.length > 0) return errors.map((error) => `${title}: ${error}`);
      console.log(`${title}: ${saw}`);
    } catch (error) {
      return [`${title}: ${messageOf(error)}`];
    }
  }
  return [];
};

const createdContainers = (): readonly string[] =>
  docker(['ps', '--all', '--filter', `label=${label}`, '--format', '{{.Names}}'])
    .stdout.split('\n')
    .filter((name) => name !== '');

const printContainer = (name: string): void => {
  const { Status, ExitCode, OOMKilled } = stateOf(name);
  console.log(`::group::${name}: ${String(Status)}, ${describeExit(ExitCode)}, OOMKilled ${String(OOMKilled)}`);
  Bun.spawnSync(['docker', 'logs', name], { stdout: 'inherit', stderr: 'inherit', timeout: dockerTimeoutMs });
  console.log('::endgroup::');
};

const [bffImage, webImage] = process.argv.slice(2);
if (bffImage === undefined || webImage === undefined) fail('BFF 이미지와 웹 이미지의 이름을 차례로 인자로 준다');
const { DATABASE_URL, REDIS_URL } = process.env;
if (!DATABASE_URL || !REDIS_URL) fail('DATABASE_URL과 REDIS_URL 환경 변수로 비어 있는 PostgreSQL과 Redis의 주소를 준다');

const newSecret = (): string => randomBytes(32).toString('hex');
const appDatabaseUrl = new URL(DATABASE_URL);
appDatabaseUrl.username = 'tooday_app_1';
appDatabaseUrl.password = newSecret();
const migrateEnv: Env = { DATABASE_URL, APP_DATABASE_URL: appDatabaseUrl.toString() };
const bffEnv: Env = {
  DATABASE_URL: appDatabaseUrl.toString(),
  REDIS_URL,
  BFF_ALLOWED_ORIGINS: 'https://web.example.com',
  BFF_TRUSTED_PROXY_HOPS: '1',
  BFF_JWT_SECRET: newSecret(),
  BFF_EMAIL_HASH_SECRET: newSecret(),
};
const migrate: Container = { name: 'tooday-check-migrate', image: bffImage, env: migrateEnv, command: migrateCommand };
const bff: Container = { name: 'tooday-check-bff', image: bffImage, env: bffEnv };
const web: Container = {
  name: 'tooday-check-web',
  image: webImage,
  env: { BFF_PUBLIC_URL: bffPublicUrl, BFF_INTERNAL_URL: urlOf(bffServer) },
};

const stages: readonly Stage[] = [
  {
    name: 'BFF 이미지로 마이그레이션을 적용한다',
    run: () => {
      start(migrate);
      const exitCode = Number(docker(['wait', migrate.name]).stdout);
      return { saw: describeExit(exitCode), errors: exitErrors(exitCode) };
    },
  },
  {
    name: `BFF를 켜고 ${bffServer.readyPath}를 기다린다`,
    run: async () => {
      start(bff);
      const { status } = await waitUntilReady(bff.name, bffServer);
      return { saw: `HTTP ${status}`, errors: [] };
    },
  },
  {
    name: `웹을 켜고 ${webServer.readyPath}를 기다린다`,
    run: async () => {
      start(web);
      const response = await waitUntilReady(web.name, webServer);
      return { saw: `HTTP ${response.status}, 공통 보안 헤더가 소스와 같다`, errors: staticFileErrors(response) };
    },
  },
  { name: 'BFF가 켜져 있을 때 /login을 연다', run: () => openLogin(200) },
  { name: 'BFF가 켜져 있을 때 API와 같은 호스트로 /login을 연다', run: () => openLogin(200, { Host: apiHost }) },
  { name: '/login이 부르는 스크립트와 스타일을 압축해 받는다', run: openScriptsAndStyles },
  {
    name: 'BFF를 SIGTERM으로 끈다',
    run: () => {
      const startedAt = Date.now();
      const exitCode = stop(bff.name, bffServer);
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      return { saw: `${seconds}초 뒤 ${describeExit(exitCode)}`, errors: exitErrors(exitCode) };
    },
  },
  { name: 'BFF가 꺼져 있을 때 /login을 연다', run: () => openLogin(200) },
  { name: 'BFF가 꺼져 있을 때 API와 같은 호스트로 /login을 연다', run: () => openLogin(500, { Host: apiHost }) },
  {
    name: '웹을 끄고 로그에서 실패한 화면을 찾는다',
    run: () => {
      const exitCode = stop(web.name, webServer);
      const { stdout, stderr } = docker(['logs', web.name]);
      return {
        saw: `ssr_route_failed 1줄(/_public), 웹 ${describeExit(exitCode)}`,
        errors: [...exitErrors(exitCode), ...routeFailureErrors(`${stdout}\n${stderr}`, ['/_public'])],
      };
    },
  },
];

const errors = await errorsInOrder(stages);
printErrors(errors);
const containers = createdContainers();
if (errors.length > 0) containers.forEach(printContainer);
if (containers.length > 0) docker(['rm', '--force', ...containers]);
process.exit(errors.length > 0 ? 1 : 0);
