import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildDocumentCsp, buildDocumentHeaders, buildWebSecurityHeaders } from '../../apps/web/src/app/security-headers.ts';
import {
  bffServer,
  type CompressionCheck,
  compressionErrors,
  containerLimits,
  documentErrors,
  exitErrors,
  migrateCommand,
  requiredEncodings,
  routeFailureErrors,
  scriptAndStylePathsOf,
  staticFileErrors,
  webServer,
} from './production-images.ts';
import { type Fields, fields, metadataOf, readResources } from './rendered-manifest.ts';

const repo = join(import.meta.dir, '../..');

const bffPublicUrl = 'https://api.example.com';
const nonce = `${'A'.repeat(22)}==`;
const otherNonce = `${'B'.repeat(22)}==`;
const commonHeaders = buildWebSecurityHeaders({ isProduction: true });
const unsignedDocumentHeaders = buildDocumentHeaders({ isProduction: true });
const documentHeaders = { ...unsignedDocumentHeaders, 'Content-Security-Policy': buildDocumentCsp(nonce, bffPublicUrl) };
const page = `<html><head><script nonce="${nonce}">1</script></head><body><script nonce="${nonce}" src="/a.js"></script></body></html>`;

const without = (headers: Record<string, string>, name: string): Record<string, string> =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));

type Answer = { readonly status?: number; readonly headers?: Record<string, string>; readonly html?: string };

const errorsOf = ({ status = 200, headers = documentHeaders, html = page }: Answer, expectedStatus = 200): readonly string[] =>
  documentErrors({ expectedStatus, response: new Response(null, { status, headers }), html, bffPublicUrl });

describe('문서 응답', () => {
  test('소스가 정한 헤더와 CSP, 같은 nonce면 통과한다', () => {
    expect(errorsOf({})).toEqual([]);
    expect(errorsOf({ status: 500 }, 500)).toEqual([]);
  });

  test.each([
    { status: 500, expectedStatus: 200 },
    { status: 200, expectedStatus: 500 },
    { status: 307, expectedStatus: 200 },
  ])('상태가 다르면 실패한다: %j', ({ status, expectedStatus }) => {
    expect(errorsOf({ status }, expectedStatus)).toEqual([`상태가 ${expectedStatus}이어야 한다(지금: ${status})`]);
  });

  test('공통 헤더는 운영 값이다', () => {
    expect(Object.keys(commonHeaders)).toContain('Strict-Transport-Security');
  });

  test.each(Object.keys(unsignedDocumentHeaders))('헤더 %s가 빠지거나 다르거나 두 번 오면 실패한다', (name) => {
    const value = unsignedDocumentHeaders[name];
    const error = (now: string | null) => [`${name} 헤더가 ${JSON.stringify(value)}여야 한다(지금: ${JSON.stringify(now)})`];
    expect(errorsOf({ headers: without(documentHeaders, name) })).toEqual(error(null));
    for (const now of ['x', `${value}, ${value}`]) {
      expect(errorsOf({ headers: { ...documentHeaders, [name]: now } })).toEqual(error(now));
    }
  });

  test.each([
    ['nonce가 없으면', '<script>2</script>', null],
    ['nonce가 비면', '<script nonce>2</script>', ''],
    ['nonce가 다르면', `<script nonce="${otherNonce}">2</script>`, otherNonce],
  ])('스크립트 하나만 %s 실패한다', (_, script, now) => {
    expect(errorsOf({ html: page.replace('</body>', `${script}</body>`) })).toEqual([
      `<script> 3개 가운데 1개가 같은 nonce를 달지 않았다(지금: ${JSON.stringify([now])})`,
    ]);
  });

  test.each([
    ['스크립트가 없으면', '<html></html>', 0],
    ['모든 스크립트에 nonce가 없으면', '<script>1</script><script>2</script>', 2],
    ['nonce의 형식이 틀리면', '<script nonce="x">1</script>', 1],
  ])('%s 실패한다', (_, html, count) => {
    expect(errorsOf({ html })).toEqual([`올바른 nonce를 단 <script>가 없다(<script> ${count}개)`]);
  });

  test('CSP가 없으면 실패한다', () => {
    const headers = without(documentHeaders, 'Content-Security-Policy');
    expect(errorsOf({ headers })).toEqual(['Content-Security-Policy 헤더가 없다']);
    expect(errorsOf({ headers, html: '<script>1</script>' })).toEqual([
      '올바른 nonce를 단 <script>가 없다(<script> 1개)',
      'Content-Security-Policy 헤더가 없다',
    ]);
  });

  test.each([
    ['nonce만', buildDocumentCsp(otherNonce, bffPublicUrl)],
    ['connect-src의 주소만', buildDocumentCsp(nonce, 'http://localhost:3002')],
    ['지시어 하나만', documentHeaders['Content-Security-Policy'].replace("; object-src 'none'", '')],
  ])('CSP의 %s 달라도 실패한다', (_, csp) => {
    expect(errorsOf({ headers: { ...documentHeaders, 'Content-Security-Policy': csp } })).toEqual([
      `Content-Security-Policy 헤더가 ${documentHeaders['Content-Security-Policy']}여야 한다(지금: ${csp})`,
    ]);
  });
});

test('정적 파일은 200이고 공통 헤더가 모두 있어야 한다', () => {
  expect(staticFileErrors(new Response(null, { headers: commonHeaders }))).toEqual([]);
  expect(staticFileErrors(new Response(null, { status: 404, headers: commonHeaders }))).toEqual([
    '상태가 200이어야 한다(지금: 404)',
  ]);
  expect(staticFileErrors(new Response(null))).toHaveLength(Object.keys(commonHeaders).length);
});

describe('문서가 부르는 스크립트와 스타일', () => {
  test('스크립트와 스타일의 경로를 한 번씩 모으고 나머지 링크와 인라인 스크립트는 뺀다', () => {
    const html = [
      '<link rel="stylesheet" href="/a.css">',
      '<link rel="modulepreload" href="/a.js">',
      '<link rel="modulepreload" href="/b.js">',
      '<link rel="icon" href="/logo.png">',
      '<link rel="preload" as="font" href="/a.woff2">',
      '<script>1</script>',
      '<script type="module" src="/a.js"></script>',
      '<script src="/c.js"></script>',
    ].join('');
    expect([...scriptAndStylePathsOf(html)].sort()).toEqual(['/a.css', '/a.js', '/b.js', '/c.js']);
  });

  const compressedHeaders = (encoding: string) => ({
    ...commonHeaders,
    'Content-Encoding': encoding,
    Vary: 'Accept-Encoding',
  });
  const checkOf = (
    { status = 200, headers }: { readonly status?: number; readonly headers: Record<string, string> },
    { encoding = 'br', plainBytes = 1024 }: Partial<Pick<CompressionCheck, 'encoding' | 'plainBytes'>> = {},
  ): CompressionCheck => ({ path: '/a.js', plainBytes, encoding, response: new Response(null, { status, headers }) });

  test('br과 gzip을 모두 요청한다', () => {
    expect([...requiredEncodings]).toEqual(['br', 'gzip']);
  });

  test('요청한 방식으로 압축해 오면 통과한다', () => {
    expect(
      compressionErrors([
        checkOf({ headers: compressedHeaders('br') }),
        checkOf({ headers: compressedHeaders('gzip') }, { encoding: 'gzip' }),
      ]),
    ).toEqual([]);
  });

  test('1,024바이트부터 압축본을 요구한다', () => {
    const plain = { headers: commonHeaders };
    expect(compressionErrors([checkOf(plain, { plainBytes: 1023 })])).toEqual([]);
    expect(compressionErrors([checkOf(plain, { plainBytes: 1024 })])).toEqual([
      '/a.js(1024바이트)를 br로 요청: Content-Encoding 헤더가 "br"여야 한다(지금: null)',
      '/a.js(1024바이트)를 br로 요청: Vary 헤더가 "Accept-Encoding"여야 한다(지금: null)',
    ]);
  });

  test('다른 방식으로 압축해 오면 실패한다', () => {
    expect(compressionErrors([checkOf({ headers: compressedHeaders('gzip') })])).toEqual([
      '/a.js(1024바이트)를 br로 요청: Content-Encoding 헤더가 "br"여야 한다(지금: "gzip")',
    ]);
  });

  test('Vary가 없으면 실패한다', () => {
    expect(compressionErrors([checkOf({ headers: without(compressedHeaders('br'), 'Vary') })])).toEqual([
      '/a.js(1024바이트)를 br로 요청: Vary 헤더가 "Accept-Encoding"여야 한다(지금: null)',
    ]);
  });

  test.each([
    { plainBytes: 9, headers: commonHeaders },
    { plainBytes: 1024, headers: compressedHeaders('br') },
  ])('크기와 관계없이 상태와 공통 헤더를 본다: $plainBytes바이트', ({ plainBytes, headers }) => {
    expect(compressionErrors([checkOf({ status: 404, headers }, { plainBytes })])).toEqual([
      `/a.js(${plainBytes}바이트)를 br로 요청: 상태가 200이어야 한다(지금: 404)`,
    ]);
    expect(compressionErrors([checkOf({ headers: without(headers, 'X-Content-Type-Options') }, { plainBytes })])).toEqual([
      `/a.js(${plainBytes}바이트)를 br로 요청: X-Content-Type-Options 헤더가 "nosniff"여야 한다(지금: null)`,
    ]);
  });

  test('앞의 파일이 맞아도 뒤의 파일을 본다', () => {
    expect(
      compressionErrors([
        checkOf({ headers: compressedHeaders('br') }),
        checkOf({ status: 404, headers: compressedHeaders('br') }),
      ]),
    ).toHaveLength(1);
  });

  test('파일이 하나도 없으면 실패한다', () => {
    expect(compressionErrors([])).toEqual(['문서가 부르는 스크립트와 스타일이 없다']);
  });
});

test.each([
  { exitCode: 1, now: '종료 코드 1' },
  { exitCode: 137, now: '종료 코드 137, SIGKILL로 강제 종료됐다' },
  { exitCode: undefined, now: '종료 코드 undefined' },
  { exitCode: Number.NaN, now: '종료 코드 NaN' },
])('종료 코드가 0이 아니면 실패한다: %j', ({ exitCode, now }) => {
  expect(exitErrors(0)).toEqual([]);
  expect(exitErrors(exitCode)).toEqual([`종료 코드가 0이어야 한다(지금: ${now}). 이유는 아래 컨테이너 로그에 있다`]);
});

describe('웹 로그', () => {
  const line = (record: Fields): string => JSON.stringify({ level: 'error', message: 'ssr_route_failed', ...record });
  const failed = line({ failedRouteId: '/_public' });

  test('ssr_route_failed만 세고 JSON이 아닌 줄과 다른 줄은 건너뛴다', () => {
    const log = ['Listening on http://0.0.0.0:3000', '', 'null', '[1]', line({ message: 'other' }), failed, ''].join('\n');
    expect(routeFailureErrors(log, ['/_public'])).toEqual([]);
  });

  test.each([
    ['0줄', '', []],
    ['2줄', `${failed}\n${failed}`, ['/_public', '/_public']],
    ['다른 라우트', line({ failedRouteId: '/_app' }), ['/_app']],
  ])('%s이면 실패한다', (_, log, now) => {
    expect(routeFailureErrors(log, ['/_public'])).toEqual([
      '웹 로그의 ssr_route_failed 줄이 1개이고 failedRouteId가 ["/_public"]이어야 한다' +
        `(지금: ${now.length}개, ${JSON.stringify(now)})`,
    ]);
  });
});

const listOf = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map((item) => fields(item) ?? {}) : []);
const jobOf = (file: string, id: string): Fields => {
  const [workflow = {}] = readResources(join(repo, '.github/workflows', file));
  return fields(fields(workflow.jobs)?.[id]) ?? {};
};

describe('CI 연결', () => {
  const runs = listOf(jobOf('test.yml', 'images').steps).map(({ run }) => String(run ?? ''));
  const builds = runs.flatMap((run, index) => {
    const [, app, image] = /^docker build -f apps\/([\w-]+)\/Dockerfile -t ([\w-]+) \.$/.exec(run) ?? [];
    return app === undefined || image === undefined ? [] : [{ app, image, index }];
  });
  const apps = builds.map(({ app }) => app).sort();

  test('두 이미지를 만든 뒤 그 이름을 BFF, 웹 순서로 검사에 넘긴다', () => {
    const imageOf = (name: string) => builds.find(({ app }) => app === name)?.image;
    const check = runs.indexOf(`bun scripts/ci/check-production-images.ts ${imageOf('bff')} ${imageOf('web')}`);
    expect(builds).toHaveLength(2);
    expect(check).toBeGreaterThan(Math.max(...builds.map(({ index }) => index)));
  });

  test('저장소의 모든 이미지를 만든다', () => {
    const dockerfiles = [...new Bun.Glob('apps/*/Dockerfile').scanSync({ cwd: repo })].sort();
    expect(apps.map((app) => `apps/${app}/Dockerfile`)).toEqual(dockerfiles);
  });

  test('images.yml이 같은 Dockerfile을 다른 입력 없이 만들어 올린다', () => {
    const job = jobOf('images.yml', 'build');
    const builds = listOf(job.steps).filter(({ uses }) => String(uses).startsWith('docker/build-push-action@'));
    expect(fields(fields(job.strategy)?.matrix)).toEqual({ app: apps });
    expect(builds.map((step) => step.with)).toEqual([
      {
        context: '.',
        file: 'apps/${{ matrix.app }}/Dockerfile',
        platforms: 'linux/amd64',
        push: true,
        tags: expect.stringContaining('/tooday-${{ matrix.app }}:'),
        'cache-from': expect.any(String),
        'cache-to': expect.any(String),
      },
    ]);
  });
});

describe('운영 매니페스트(deploy/k8s)', () => {
  const podOf = (file: string, kind: string, name: string, image: string) => {
    const resource = readResources(join(repo, 'deploy/k8s/base', file)).find(
      (candidate) => candidate.kind === kind && metadataOf(candidate).name === name,
    );
    const spec = fields(fields(fields(resource?.spec)?.template)?.spec) ?? {};
    const container = listOf(spec.containers).find((candidate) => candidate.image === image) ?? {};
    return { spec, container };
  };
  const bff = podOf('bff.yaml', 'Deployment', 'bff', 'tooday-bff');
  const web = podOf('web.yaml', 'Deployment', 'web', 'tooday-web');
  const migrate = podOf('bff-migrate-job.yaml', 'Job', 'bff-migrate', 'tooday-bff');

  test.each([
    { name: 'bff', pod: bff },
    { name: 'web', pod: web },
    { name: 'bff-migrate', pod: migrate },
  ])('$name과 같은 제한으로 켠다', ({ pod: { spec, container } }) => {
    const { runAsUser, runAsGroup } = fields(spec.securityContext) ?? {};
    expect(spec.securityContext).toEqual({
      runAsNonRoot: true,
      runAsUser,
      runAsGroup,
      seccompProfile: { type: 'RuntimeDefault' },
    });
    expect(container.securityContext).toEqual({
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      capabilities: { drop: ['ALL'] },
    });
    expect(spec.volumes).toEqual([{ name: 'tmp', emptyDir: {} }]);
    expect(container.volumeMounts).toEqual([{ name: 'tmp', mountPath: '/tmp' }]);
    expect([...containerLimits]).toEqual([
      `--user=${String(runAsUser)}:${String(runAsGroup)}`,
      '--read-only',
      '--tmpfs=/tmp',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
    ]);
  });

  test.each([
    { name: 'bff', pod: bff, server: bffServer },
    { name: 'web', pod: web, server: webServer },
  ])('$name과 같은 포트와 경로로 준비를 확인하고 같은 시간 안에 끈다', ({ pod: { spec, container }, server }) => {
    const ports = listOf(container.ports).map(({ name, containerPort }) => ({ name, containerPort }));
    expect(ports).toEqual([{ name: 'http', containerPort: server.port }]);
    expect(fields(container.readinessProbe)?.httpGet).toEqual({ path: server.readyPath, port: 'http' });
    expect(spec.terminationGracePeriodSeconds).toBe(server.stopTimeoutSeconds);
  });

  test('앱은 앱의 비밀만, 마이그레이션 Job은 소유자의 비밀과 앱의 DB 주소만 받는다', () => {
    const environmentOf = ({ container: { env, envFrom } }: { container: Fields }) => ({ env, envFrom });
    expect(environmentOf(bff)).toEqual({
      env: undefined,
      envFrom: [{ configMapRef: { name: 'bff-config' } }, { secretRef: { name: 'bff-secrets' } }],
    });
    expect(environmentOf(migrate)).toEqual({
      env: [{ name: 'APP_DATABASE_URL', valueFrom: { secretKeyRef: { name: 'bff-secrets', key: 'DATABASE_URL' } } }],
      envFrom: [{ configMapRef: { name: 'bff-config' } }, { secretRef: { name: 'bff-migrate-secrets' } }],
    });
  });

  test('운영의 비밀마다 Secrets Manager의 이름이 정해져 있다', () => {
    const secrets = readResources(join(repo, 'deploy/k8s/overlays/production/external-secret.yaml')).map(({ spec }) => {
      const { target, data, dataFrom } = fields(spec) ?? {};
      return { name: fields(target)?.name, data, dataFrom };
    });
    expect(secrets).toEqual([
      { name: 'bff-secrets', data: undefined, dataFrom: [{ extract: { key: 'tooday/production/bff' } }] },
      { name: 'bff-migrate-secrets', data: undefined, dataFrom: [{ extract: { key: 'tooday/production/bff-migrate' } }] },
    ]);
  });

  test('로컬 클러스터도 같은 두 비밀로 앱과 소유자의 계정을 나눈다', () => {
    const [kustomization = {}] = readResources(join(repo, 'deploy/k8s/overlays/local/kustomization.yaml'));
    expect(kustomization.secretGenerator).toEqual([
      {
        name: 'bff-secrets',
        options: { disableNameSuffixHash: true },
        literals: ['DATABASE_URL=postgres://tooday_app_1:tooday@postgres:5432/tooday', 'REDIS_URL=redis://redis:6379'],
      },
      {
        name: 'bff-migrate-secrets',
        options: { disableNameSuffixHash: true },
        literals: ['DATABASE_URL=postgres://tooday:tooday@postgres:5432/tooday'],
      },
    ]);
  });

  test('마이그레이션은 Job의 명령을, 서버는 이미지의 기본 명령을 쓴다', () => {
    const commandOf = ({ container: { command, args, workingDir } }: { container: Fields }) => ({ command, args, workingDir });
    const imageDefault = { command: undefined, args: undefined, workingDir: undefined };
    expect(commandOf(migrate)).toEqual({ ...imageDefault, command: [...migrateCommand] });
    expect([bff, web].map(commandOf)).toEqual([imageDefault, imageDefault]);
  });
});
