import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-web-stickiness.ts');
const workDir = mkdtempSync(join(tmpdir(), 'web-stickiness-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const attributesKey = 'alb.ingress.kubernetes.io/target-group-attributes';
const targetTypeKey = 'alb.ingress.kubernetes.io/target-type';
const drain = 'deregistration_delay.timeout_seconds=30';
const duration = 'stickiness.lb_cookie.duration_seconds=60';
const sticky = `stickiness.enabled=true,stickiness.type=lb_cookie,${duration}`;
const valid = `${drain},${sticky}`;

type Annotations = Record<string, string>;

const service = (name: string, annotations: Annotations = {}, namespace = 'tooday') => ({
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name, namespace, annotations },
});
const web = (attributes: string) => service('web', { [attributesKey]: attributes });
const bff = service('bff');
const backend = (name: string) => ({ service: { name, port: { name: 'http' } } });
const ingress = (annotations: Annotations = {}, backends = ['web', 'bff']) => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 'tooday',
    namespace: 'tooday',
    annotations: { [targetTypeKey]: 'ip', [attributesKey]: drain, ...annotations },
  },
  spec: { rules: backends.map((name) => ({ http: { paths: [{ path: '/', pathType: 'Prefix', backend: backend(name) }] } })) },
});

let fileCount = 0;
const run = (...resources: unknown[]) => {
  fileCount += 1;
  const file = join(workDir, `rendered-${fileCount}.yaml`);
  writeFileSync(file, resources.map((resource) => JSON.stringify(resource)).join('\n---\n'));
  const result = Bun.spawnSync([process.execPath, script, file]);
  const stdout = result.stdout.toString();
  return { exitCode: result.exitCode, stdout, errors: stdout.split('\n').filter((line) => line.startsWith('::error file=')) };
};

describe('통과', () => {
  test('지금 렌더 결과 모양: web에만 켜고 bff는 Ingress의 값을 그대로 쓴다', () => {
    const { exitCode, stdout } = run(bff, web(valid), ingress());
    expect(exitCode).toBe(0);
    expect(stdout).toContain('ALB 대상 그룹 2개 중 Service web의 것만 고정 세션을 쓴다');
  });

  test.each([
    ['bff에 끈다고 적었다', [service('bff', { [attributesKey]: `${drain},stickiness.enabled=false` }), web(valid), ingress()]],
    [
      'Ingress에 켰지만 bff에서 껐다',
      [
        service('bff', { [attributesKey]: valid.replace('enabled=true', 'enabled=false') }),
        service('web'),
        ingress({ [attributesKey]: valid }),
      ],
    ],
    [
      'Ingress가 가리키지 않는 서비스의 주석은 대상 그룹에 걸리지 않는다',
      [bff, web(valid), service('admin', { [attributesKey]: valid }), ingress()],
    ],
    ['다른 네임스페이스의 같은 이름은 보지 않는다', [service('web', {}, 'other'), bff, web(valid), ingress()]],
  ])('%s', (_name, resources) => {
    expect(run(...resources).exitCode).toBe(0);
  });
});

describe('web에 고정 세션이 제대로 걸리지 않으면 거부한다', () => {
  test.each([
    [
      'Ingress의 값만 있다',
      drain,
      [
        'stickiness.enabled가 true여야 한다(지금: false)',
        'stickiness.type가 lb_cookie여야 한다(지금: 없음)',
        'stickiness.lb_cookie.duration_seconds가 60여야 한다(지금: 없음)',
      ],
    ],
    ['껐다', valid.replace('enabled=true', 'enabled=false'), ['stickiness.enabled가 true여야 한다(지금: false)']],
    ['값의 대소문자가 다르다', valid.replace('enabled=true', 'enabled=True'), ['stickiness.enabled가 true여야 한다(지금: True)']],
    ['앱의 쿠키를 쓴다', valid.replace('=lb_cookie', '=app_cookie'), ['stickiness.type가 lb_cookie여야 한다(지금: app_cookie)']],
    ['시간이 다르다', `${valid}0`, ['stickiness.lb_cookie.duration_seconds가 60여야 한다(지금: 600)']],
    ['시간이 없다', valid.replace(`,${duration}`, ''), ['stickiness.lb_cookie.duration_seconds가 60여야 한다(지금: 없음)']],
    [
      '시간의 키에 오타가 있다',
      valid.replace('_seconds=60', '_second=60'),
      ['stickiness.lb_cookie.duration_seconds가 60여야 한다(지금: 없음)'],
    ],
    ['Ingress의 대상 해제 지연을 빠뜨렸다', sticky, ['deregistration_delay.timeout_seconds가 30여야 한다(지금: 없음)']],
    [
      '대상 해제 지연이 Ingress와 다르다',
      valid.replace(drain, drain.replace('30', '5')),
      ['deregistration_delay.timeout_seconds가 30여야 한다(지금: 5)'],
    ],
    ['같은 키가 두 번 있다', `stickiness.enabled=false,${valid}`, ['stickiness.enabled가 두 번 이상 있다']],
    ['쉼표로 끝난다', `${valid},`, ['값이 쉼표로 끝난다', 'stickiness.lb_cookie.duration_seconds가 60여야 한다(지금: 60,)']],
    ['키=값이 아닌 항목이 있다', `${valid},stickiness`, ['키=값 형식이 아닌 항목 "stickiness"']],
  ])('%s', (_name, attributes, messages) => {
    const { exitCode, errors } = run(bff, web(attributes), ingress());
    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(messages.length);
    for (const message of messages) expect(errors.join('\n')).toContain(message);
    for (const error of errors) expect(error).toContain('Ingress tooday/tooday → Service tooday/web: ');
  });

  test('Ingress에 속성이 늘었는데 web이 옛 값만 옮겨 적었다', () => {
    const { exitCode, errors } = run(bff, web(valid), ingress({ [attributesKey]: `${drain},slow_start.duration_seconds=30` }));
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('slow_start.duration_seconds가 30여야 한다(지금: 없음)')]);
  });

  test.each([
    ['Ingress의 대상이 instance다', { [attributesKey]: valid }, { [targetTypeKey]: 'instance' }],
    ['Service의 주석이 Ingress의 ip를 instance로 바꿨다', { [attributesKey]: valid, [targetTypeKey]: 'instance' }, {}],
  ])('%s', (_name, webAnnotations, ingressAnnotations) => {
    const { exitCode, errors } = run(bff, service('web', webAnnotations), ingress(ingressAnnotations));
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('target-type이 ip여야 한다(지금: instance)')]);
  });
});

describe('다른 서비스에 고정 세션이 걸리면 거부한다', () => {
  test.each([
    ['bff에도 켰다', service('bff', { [attributesKey]: valid }), web(valid), ingress()],
    ['web 대신 Ingress에 켜서 bff에도 걸린다', bff, service('web'), ingress({ [attributesKey]: valid })],
  ])('%s', (_name, ...resources) => {
    const { exitCode, errors } = run(...resources);
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('Service tooday/bff: ')]);
    expect(errors[0]).toContain('stickiness.enabled가 false여야 한다(지금: true)');
  });

  const main = ingress();
  const adminIngress = { ...ingress({}, ['admin']), metadata: { ...main.metadata, name: 'admin' } };
  const stickyAdmin = service('admin', { [attributesKey]: valid });

  test.each([
    ['앞', [adminIngress, main]],
    ['뒤', [main, adminIngress]],
  ])('Ingress가 둘이면 모두 본다: 켠 쪽이 %s', (_name, ingresses) => {
    const { exitCode, errors } = run(bff, web(valid), stickyAdmin, ...ingresses);
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('Ingress tooday/admin → Service tooday/admin: ')]);
  });

  test.each([
    ['앞', ['admin', 'web']],
    ['뒤', ['web', 'admin']],
  ])('한 규칙의 경로가 둘이면 모두 본다: 켠 쪽이 %s', (_name, names) => {
    const paths = names.map((name) => ({ path: `/${name}`, pathType: 'Prefix', backend: backend(name) }));
    const { exitCode, errors } = run(web(valid), stickyAdmin, { ...main, spec: { rules: [{ http: { paths } }] } });
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('Ingress tooday/tooday → Service tooday/admin: ')]);
  });

  test('defaultBackend가 가리키는 서비스도 본다', () => {
    const { spec, ...rest } = ingress({ [attributesKey]: valid }, ['web']);
    const { exitCode, errors } = run(bff, service('web'), { ...rest, spec: { ...spec, defaultBackend: backend('bff') } });
    expect(exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining('Service tooday/bff: ')]);
  });
});

test.each([
  ['Ingress가 없다', [web(valid)], 'Service web을 가리키는 Ingress가 렌더 결과에 없다'],
  [
    'Ingress가 web을 가리키지 않는다',
    [web(valid), bff, ingress({}, ['bff'])],
    'Service web을 가리키는 Ingress가 렌더 결과에 없다',
  ],
  ['Ingress가 가리키는 Service가 없다', [bff, ingress()], '가리키는 Service web이 렌더 결과에 없다'],
])('볼 대상이 없으면 거부한다: %s', (_name, resources, message) => {
  const { exitCode, errors } = run(...resources);
  expect(exitCode).toBe(1);
  expect(errors).toEqual([expect.stringContaining(message)]);
});
