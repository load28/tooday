import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Fields } from './rendered-manifest.ts';

const script = join(import.meta.dir, 'check-egress-policies.ts');
const workDir = mkdtempSync(join(tmpdir(), 'egress-policies-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const nameLabel = 'app.kubernetes.io/name';
const labelled = (name: string) => ({ podSelector: { matchLabels: { [nameLabel]: name } } });
const everyPod = { podSelector: {} };
const vpc = { ipBlock: { cidr: '10.0.0.0/16' } };
const toVpc = (port: number) => ({ to: [vpc], ports: [{ port }] });

const workload = (
  apiVersion: string,
  kind: string,
  name: string,
  labels: Fields = { [nameLabel]: name },
  podSpec: Fields = {},
) => ({
  apiVersion,
  kind,
  metadata: { name, namespace: 'tooday' },
  spec: {
    template: {
      metadata: { labels },
      spec: { containers: [{ name, ports: [{ name: 'http', containerPort: 3002 }] }], ...podSpec },
    },
  },
});
const policy = <Spec>(name: string, spec: Spec, namespace = 'tooday') => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name, namespace },
  spec,
});
const egress = (name: string, selector: Fields, rules: unknown) =>
  policy(name, { ...selector, policyTypes: ['Egress'], egress: rules });
const service = (port: Fields, selector: Fields = { [nameLabel]: 'bff' }, name = 'bff') => ({
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name, namespace: 'tooday' },
  spec: { selector, ports: [port] },
});
const webConfig = (address: string, name = 'web-config-abc') => ({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: { name, namespace: 'tooday' },
  data: { BFF_INTERNAL_URL: address },
});
const configRef = (name: string) => ({ configMapRef: { name } });
const webPod = (container: Fields = {}, podSpec: Fields = {}) => ({
  containers: [{ name: 'web', envFrom: [configRef('web-config-abc')], ...container }],
  ...podSpec,
});
const webDeployment = (podSpec: Fields = webPod()) => workload('apps/v1', 'Deployment', 'web', { [nameLabel]: 'web' }, podSpec);

const jobs = {
  podSelector: { matchExpressions: [{ key: nameLabel, operator: 'In', values: ['bff-migrate', 'bff-owner-command'] }] },
};
const kubeDns = {
  namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } },
  podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } },
};
const toDns = {
  to: [kubeDns],
  ports: [
    { port: 53, protocol: 'UDP' },
    { port: 53, protocol: 'TCP' },
  ],
};
const webRule = { to: [labelled('bff')], ports: [{ port: 3002 }] };
const bffRules = [toVpc(5432), toVpc(6379)];

const good = {
  bff: workload('apps/v1', 'Deployment', 'bff'),
  web: webDeployment(),
  migrate: workload('batch/v1', 'Job', 'bff-migrate'),
  service: service({ port: 3002, targetPort: 'http' }),
  webConfig: webConfig('http://bff:3002'),
  ingress: policy('bff-ingress', {
    ...labelled('bff'),
    policyTypes: ['Ingress'],
    ingress: [{ from: [labelled('web')] }, { from: [vpc] }],
  }),
  deny: policy('default-deny-egress', { ...everyPod, policyTypes: ['Egress'] }),
  dns: egress('dns-egress', everyPod, [toDns]),
  webEgress: egress('web-egress', labelled('web'), [webRule]),
  bffEgress: egress('bff-egress', labelled('bff'), bffRules),
  jobEgress: egress('bff-job-egress', jobs, [toVpc(5432)]),
};
const ownerCommand = {
  ...workload('batch/v1', 'Job', 'bff-owner-command'),
  metadata: { generateName: 'bff-owner-command-', namespace: 'tooday' },
};

const toYaml = (resources: readonly unknown[]) => resources.map((resource) => JSON.stringify(resource)).join('\n---\n');

let caseCount = 0;
const run = (changes: Record<string, unknown> = {}, operations: readonly unknown[] = [ownerCommand]) => {
  caseCount += 1;
  const file = join(workDir, `rendered-${caseCount}.yaml`);
  const directory = join(workDir, `operations-${caseCount}`);
  mkdirSync(directory);
  writeFileSync(file, toYaml(Object.values({ ...good, ...changes }).filter((resource) => resource !== undefined)));
  writeFileSync(join(directory, 'jobs.yaml'), toYaml(operations));
  const { exitCode, stdout } = Bun.spawnSync([process.execPath, script, file, directory]);
  return { exitCode, lines: stdout.toString().replaceAll(file, '<렌더>').trimEnd().split('\n') };
};

const web = 'Deployment tooday/web';
const bff = 'Deployment tooday/bff';
const migrate = 'Job tooday/bff-migrate';
const owner = 'Job tooday/bff-owner-command-';

const dnsRoutes = ['TCP', 'UDP'].map((protocol) => `Pod kubernetes.io/metadata.name=kube-system/k8s-app=kube-dns:53/${protocol}`);
const bffRoute = 'Pod app.kubernetes.io/name=bff:3002/TCP';
const allowed: Record<string, readonly string[]> = {
  [web]: [bffRoute, ...dnsRoutes],
  [bff]: [...dnsRoutes, 'VPC 대역:5432/TCP', 'VPC 대역:6379/TCP'],
  [migrate]: [...dnsRoutes, 'VPC 대역:5432/TCP'],
  [owner]: [...dnsRoutes, 'VPC 대역:5432/TCP'],
};

const error = (message: string) => `::error file=<렌더>::${message}`;
const failed = (...messages: readonly string[]) => ({ exitCode: 1, lines: messages.map(error) });
const differs = (name: string, actual: readonly string[]) => {
  const table = allowed[name] ?? [];
  const unlisted = actual.filter((route) => !table.includes(route)).join(', ') || '없음';
  const missing = table.filter((route) => !actual.includes(route)).join(', ') || '없음';
  return `${name}: 나갈 수 있는 곳이 표와 같아야 한다(표에 없는 것: ${unlisted} / 표에서 빠진 것: ${missing})`;
};
const unused = (name: string) =>
  `NetworkPolicy ${name}: 고르는 워크로드가 없다 — 이름표가 틀렸거나, 매니페스트에 없고 ` +
  '쿠버네티스가 Pod에 붙이는 이름표(pod-template-hash, job-name)를 고른다';
const opens = (name: string, route: string) => differs(name, [...(allowed[name] ?? []), route]);

test('정해 둔 곳에만 나가면 통과한다', () => {
  expect(run()).toEqual({
    exitCode: 0,
    lines: [`<렌더>: 워크로드 4개(${bff}, ${web}, ${migrate}, ${owner})가 정해 둔 곳에만 나간다`],
  });
});

describe('규칙이 빠지면 실패한다', () => {
  test('DB로 가는 규칙', () => {
    expect(run({ bffEgress: undefined })).toEqual(failed(differs(bff, dnsRoutes)));
    expect(run({ jobEgress: undefined })).toEqual(failed(differs(migrate, dnsRoutes), differs(owner, dnsRoutes)));
  });

  test('다른 네임스페이스에 있는 규칙은 세지 않는다', () => {
    expect(run({ webEgress: policy('web-egress', good.webEgress.spec, 'other') })).toEqual(
      failed(differs(web, dnsRoutes), unused('other/web-egress')),
    );
  });

  test('다른 네임스페이스의 모든 Pod를 고르는 규칙은 세지 않는다', () => {
    const dns = policy('dns-egress', good.dns.spec, 'other');
    const { lines } = run({ dns });
    expect(lines[0]).toBe(error('tooday: 빈 podSelector로 모든 Pod를 고르는 규칙이 여는 곳은 DNS뿐이어야 한다(지금: 없음)'));
    expect(lines.at(-1)).toBe(error(unused('other/dns-egress')));
  });

  test('Argo CD가 적용하지 않는 deploy/k8s/operations의 규칙은 세지 않는다', () => {
    expect(run({ webEgress: undefined }, [ownerCommand, good.webEgress])).toEqual(failed(differs(web, dnsRoutes)));
  });

  test('들어오는 쪽만 다루는 규칙의 egress는 세지 않는다', () => {
    const webEgress = policy('web-egress', { ...labelled('web'), policyTypes: ['Ingress'], egress: [webRule] });
    expect(run({ webEgress })).toEqual(failed(differs(web, dnsRoutes)));
  });

  test('나가는 규칙이 하나도 없다', () => {
    const none = { deny: undefined, dns: undefined, webEgress: undefined, bffEgress: undefined, jobEgress: undefined };
    expect(run(none)).toEqual(
      failed(
        'tooday: 빈 podSelector로 모든 Pod를 고르는 규칙이 여는 곳은 DNS뿐이어야 한다(지금: 없음)',
        ...[bff, web, migrate, owner].map((name) => differs(name, ['막는 규칙 없음'])),
      ),
    );
  });
});

describe('길이 더 열리면 실패한다', () => {
  test.each<[string, Fields, string]>([
    [
      '다른 대역',
      { to: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [{ port: 5432 }] },
      '{"ipBlock":{"cidr":"0.0.0.0/0"}}:5432/TCP',
    ],
    [
      'ipBlock의 except',
      { to: [{ ipBlock: { ...vpc.ipBlock, except: ['10.0.1.0/24'] } }], ports: [{ port: 5432 }] },
      '{"ipBlock":{"cidr":"10.0.0.0/16","except":["10.0.1.0/24"]}}:5432/TCP',
    ],
    ['to가 없다', { ports: [{ port: 5432 }] }, '모든 곳:5432/TCP'],
    ['to가 비었다', { to: [], ports: [{ port: 5432 }] }, '모든 곳:5432/TCP'],
    ['ports가 없다', { to: [vpc] }, 'VPC 대역:모든 포트'],
    ['ports가 비었다', { to: [vpc], ports: [] }, 'VPC 대역:모든 포트'],
    ['port가 없다', { to: [vpc], ports: [{ protocol: 'TCP' }] }, 'VPC 대역:모든 포트/TCP'],
    ['포트의 범위', { to: [vpc], ports: [{ port: 5432, endPort: 6000 }] }, 'VPC 대역:5432-6000/TCP'],
    ['포트의 이름', { to: [vpc], ports: [{ port: 'postgres' }] }, 'VPC 대역:"postgres"/TCP'],
    ['글자로 적은 숫자', { to: [vpc], ports: [{ port: '5432' }] }, 'VPC 대역:"5432"/TCP'],
    ['프로토콜', { to: [vpc], ports: [{ port: 5432, protocol: 'UDP' }] }, 'VPC 대역:5432/UDP'],
    ['네임스페이스만 고른다', { to: [{ namespaceSelector: {} }], ports: [{ port: 5432 }] }, 'Pod 전부/전부:5432/TCP'],
    ['빈 podSelector', { to: [everyPod], ports: [{ port: 5432 }] }, 'Pod 전부:5432/TCP'],
    ['빈 목적지', { to: [{}], ports: [{ port: 5432 }] }, 'Pod 전부:5432/TCP'],
    [
      '목적지의 matchExpressions',
      {
        to: [{ podSelector: { matchExpressions: [{ key: nameLabel, operator: 'In', values: ['bff', 'web'] }] } }],
        ports: [{ port: 3002 }],
      },
      'Pod app.kubernetes.io/name in (bff|web):3002/TCP',
    ],
    [
      '목적지가 쿠버네티스가 붙이는 이름표를 고른다',
      { to: [{ podSelector: { matchLabels: { 'job-name': 'bff-migrate' } } }], ports: [{ port: 3002 }] },
      'Pod job-name=bff-migrate:3002/TCP',
    ],
    [
      '둘째 목적지',
      { to: [labelled('bff'), { ipBlock: { cidr: '0.0.0.0/0' } }], ports: [{ port: 3002 }] },
      '{"ipBlock":{"cidr":"0.0.0.0/0"}}:3002/TCP',
    ],
    [
      '다른 네임스페이스의 bff',
      { to: [{ ...labelled('bff'), namespaceSelector: {} }], ports: [{ port: 3002 }] },
      'Pod 전부/app.kubernetes.io/name=bff:3002/TCP',
    ],
  ])('%s', (_label, rule, route) => {
    expect(run({ webEgress: egress('web-egress', labelled('web'), [webRule, rule]) })).toEqual(failed(opens(web, route)));
  });

  test.each<[string, Fields]>([
    ['matchLabels', { matchLabels: { [nameLabel]: 'web' } }],
    ['In', { matchExpressions: [{ key: nameLabel, operator: 'In', values: ['web'] }] }],
    [
      '이름표 둘',
      { matchLabels: { [nameLabel]: 'web' }, matchExpressions: [{ key: nameLabel, operator: 'In', values: ['web', 'bff'] }] },
    ],
  ])('%s로 고르는 규칙을 더한다', (_label, podSelector) => {
    expect(run({ extra: egress('extra', { podSelector }, [toVpc(5432)]) })).toEqual(failed(opens(web, 'VPC 대역:5432/TCP')));
  });

  test('들어오는 쪽도 함께 다루는 규칙을 더한다', () => {
    const extra = policy('extra', { ...labelled('web'), policyTypes: ['Ingress', 'Egress'], egress: [toVpc(5432)] });
    expect(run({ extra })).toEqual(failed(opens(web, 'VPC 대역:5432/TCP')));
  });

  test.each<[string, Fields]>([
    [
      '쿠버네티스가 Deployment의 Pod에 붙이는 이름표',
      { matchExpressions: [{ key: 'pod-template-hash', operator: 'In', values: ['abc'] }] },
    ],
    ['쿠버네티스가 Job의 Pod에 붙이는 이름표', { matchLabels: { 'job-name': 'bff-migrate' } }],
    ['둘 가운데 하나만 맞는 이름표', { matchLabels: { [nameLabel]: 'web', 'pod-template-hash': 'abc' } }],
    ['틀린 이름표', { matchLabels: { [nameLabel]: 'wbe' } }],
  ])('고르는 워크로드가 없는 규칙을 더한다: %s', (_label, podSelector) => {
    expect(run({ extra: egress('extra', { podSelector }, [{}]) })).toEqual(failed(unused('tooday/extra')));
  });

  test('모든 Pod를 고르는 규칙을 더한다', () => {
    const route = 'VPC 대역:9999/TCP';
    expect(run({ extra: egress('extra', everyPod, [toVpc(9999)]) })).toEqual(
      failed(
        `tooday: 빈 podSelector로 모든 Pod를 고르는 규칙이 여는 곳은 DNS뿐이어야 한다(지금: ${[...dnsRoutes, route].join(', ')})`,
        ...[bff, web, migrate, owner].map((name) => opens(name, route)),
      ),
    );
  });

  test.each([true, 'yes'])('hostNetwork가 %p이다', (hostNetwork) => {
    expect(run({ web: webDeployment(webPod({}, { hostNetwork })) })).toEqual(
      failed(differs(web, ['노드의 네트워크(규칙이 걸리지 않을 수 있다)'])),
    );
  });
});

test('기본으로 막는 규칙이 정해 둔 이름표의 Pod만 고르면 실패한다', () => {
  const values = ['bff', 'web', 'bff-migrate', 'bff-owner-command'];
  const named = { podSelector: { matchExpressions: [{ key: nameLabel, operator: 'In', values }] } };
  expect(run({ deny: egress('default-deny-egress', named, []), dns: egress('dns-egress', named, [toDns]) })).toEqual(
    failed('tooday: 빈 podSelector로 모든 Pod를 고르는 규칙이 여는 곳은 DNS뿐이어야 한다(지금: 없음)'),
  );
});

describe('워크로드가 표와 다르면 실패한다', () => {
  test('표에 없는 워크로드', () => {
    expect(run({ extra: workload('batch/v1', 'Job', 'report') })).toEqual(failed(differs('Job tooday/report', dnsRoutes)));
  });

  test('이미 있는 이름표를 단 새 워크로드', () => {
    const extra = workload('apps/v1', 'Deployment', 'debug', { [nameLabel]: 'web' });
    expect(run({ extra })).toEqual(failed(differs('Deployment tooday/debug', [bffRoute, ...dnsRoutes])));
  });

  test('deploy/k8s/operations의 새 워크로드', () => {
    expect(run({}, [ownerCommand, workload('batch/v1', 'Job', 'report')])).toEqual(
      failed(differs('Job tooday/report', dnsRoutes)),
    );
  });

  test('표에 적은 워크로드가 없다', () => {
    expect(run({ web: undefined })).toEqual(failed(`${web}: 표에 적은 워크로드가 없다`, unused('tooday/web-egress')));
    expect(run({}, [])).toEqual(failed(`${owner}: 표에 적은 워크로드가 없다`));
  });
});

describe('읽을 수 없는 꼴이면 실패한다', () => {
  const keysOf = (at: string, keys: string, value: unknown) =>
    `NetworkPolicy tooday/extra spec${at}: 키가 ${keys} 안에 있는 객체여야 한다(지금: ${JSON.stringify(value) ?? '없음'}) — 검사를 넓히는 변경이 먼저 필요하다`;
  const listOf = (at: string, value: unknown) =>
    `NetworkPolicy tooday/extra spec${at}: 배열이어야 한다(지금: ${JSON.stringify(value)})`;
  const typesOf = (value: unknown) =>
    `NetworkPolicy tooday/extra spec.policyTypes: Ingress, Egress 가운데 하나 이상을 적어야 한다(지금: ${JSON.stringify(value) ?? '없음'}) — ` +
    '적지 않으면 egress가 있는지에 따라 막는 방향이 달라진다';
  const types = { policyTypes: ['Egress'] };
  const rule = (value: unknown) => ({ ...labelled('web'), ...types, egress: [value] });
  const selecting = (podSelector: unknown) => ({ podSelector, ...types });

  test.each<[string, unknown, string]>([
    ['spec이 없다', undefined, keysOf('', 'podSelector, policyTypes, ingress, egress', undefined)],
    ['policyTypes가 없다', { ...labelled('web'), egress: [toVpc(5432)] }, typesOf(undefined)],
    ['policyTypes가 비었다', { ...labelled('web'), policyTypes: [], egress: [toVpc(5432)] }, typesOf([])],
    ['policyTypes의 모르는 값', { ...labelled('web'), policyTypes: ['egress'], egress: [toVpc(5432)] }, typesOf(['egress'])],
    ['podSelector가 없다', types, keysOf('.podSelector', 'matchLabels, matchExpressions', undefined)],
    [
      'podSelector의 모르는 키',
      selecting({ matchNames: ['web'] }),
      keysOf('.podSelector', 'matchLabels, matchExpressions', { matchNames: ['web'] }),
    ],
    [
      'matchLabels가 배열이다',
      selecting({ matchLabels: ['web'] }),
      'NetworkPolicy tooday/extra spec.podSelector.matchLabels: 객체여야 한다(지금: ["web"])',
    ],
    ['matchExpressions가 객체다', selecting({ matchExpressions: {} }), listOf('.podSelector.matchExpressions', {})],
    ['egress가 객체다', { ...labelled('web'), ...types, egress: toVpc(5432) }, listOf('.egress', toVpc(5432))],
    ['규칙이 비었다(null)', rule(null), keysOf('.egress[0]', 'to, ports', null)],
    ['규칙의 모르는 키', rule({ toFQDNs: [] }), keysOf('.egress[0]', 'to, ports', { toFQDNs: [] })],
    ['to가 객체다', rule({ to: vpc }), listOf('.egress[0].to', vpc)],
    [
      '목적지의 모르는 키',
      rule({ to: [{ serviceSelector: {} }] }),
      keysOf('.egress[0].to[0]', 'ipBlock, namespaceSelector, podSelector', { serviceSelector: {} }),
    ],
    [
      '목적지 podSelector의 모르는 키',
      rule({ to: [{ podSelector: { matchNames: [] } }] }),
      keysOf('.egress[0].to[0].podSelector', 'matchLabels, matchExpressions', { matchNames: [] }),
    ],
    [
      '목적지 namespaceSelector의 모르는 키',
      rule({ to: [{ namespaceSelector: { matchNames: [] } }] }),
      keysOf('.egress[0].to[0].namespaceSelector', 'matchLabels, matchExpressions', { matchNames: [] }),
    ],
    ['ports가 객체다', rule({ to: [vpc], ports: { port: 5432 } }), listOf('.egress[0].ports', { port: 5432 })],
    [
      '포트의 모르는 키',
      rule({ to: [vpc], ports: [{ port: 5432, name: 'x' }] }),
      keysOf('.egress[0].ports[0]', 'port, endPort, protocol', { port: 5432, name: 'x' }),
    ],
    ...[
      { key: nameLabel, operator: 'Exists' },
      { key: nameLabel, operator: 'DoesNotExist' },
      { key: nameLabel, operator: 'NotIn', values: ['bff'] },
      { key: nameLabel, operator: 'In', values: 'web' },
    ].map((expression): [string, unknown, string] => [
      `matchExpressions의 ${JSON.stringify(expression)}`,
      selecting({ matchExpressions: [expression] }),
      `NetworkPolicy tooday/extra spec.podSelector.matchExpressions[0]: operator가 In이고 values가 배열이어야 한다(지금: ${JSON.stringify(expression)}) — 검사를 넓히는 변경이 먼저 필요하다`,
    ]),
    [
      'matchExpressions의 모르는 키',
      selecting({ matchExpressions: [{ key: nameLabel, operator: 'In', values: ['web'], optional: true }] }),
      keysOf('.podSelector.matchExpressions[0]', 'key, operator, values', {
        key: nameLabel,
        operator: 'In',
        values: ['web'],
        optional: true,
      }),
    ],
  ])('%s', (_label, spec, message) => {
    expect(run({ extra: policy('extra', spec) })).toEqual(failed(message));
  });

  test('VPC 대역을 정하는 규칙이 없거나 여러 대역을 연다', () => {
    const message = (blocks: string) => `NetworkPolicy bff-ingress: VPC 대역을 여는 ipBlock이 하나여야 한다(지금: ${blocks})`;
    expect(run({ ingress: undefined })).toEqual(failed(message('[]')));
    const wider = { ...good.ingress.spec, ingress: [{ from: [vpc, { ipBlock: { cidr: '0.0.0.0/0' } }] }] };
    expect(run({ ingress: policy('bff-ingress', wider) })).toEqual(
      failed(message('[{"cidr":"10.0.0.0/16"},{"cidr":"0.0.0.0/0"}]')),
    );
  });
});

describe('VPC CNI가 규칙을 함께 거는 이름', () => {
  const overlap = (name: string, group: string) =>
    `${name}: Pod 이름의 앞부분(${group})이 다른 워크로드와 겹친다 — VPC CNI는 이름의 마지막 - 앞이 같은 Pod에 같은 규칙을 건다`;

  test('다른 종류의 워크로드와 이름이 같으면 실패한다', () => {
    const { exitCode, lines } = run({ extra: workload('apps/v1', 'StatefulSet', 'bff-migrate') });
    const group = 'tooday/bff-migrate';
    expect(lines.slice(1)).toEqual([error(overlap(migrate, group)), error(overlap(`StatefulSet ${group}`, group))]);
    expect(exitCode).toBe(1);
  });

  test('직접 만든 Pod의 마지막 - 앞이 Job의 이름과 같으면 실패한다', () => {
    const pod = { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'bff-migrate-debug', namespace: 'tooday' }, spec: {} };
    const { lines } = run({ extra: pod });
    expect(lines.slice(1)).toEqual([
      error(overlap(migrate, 'tooday/bff-migrate')),
      error(overlap('Pod tooday/bff-migrate-debug', 'tooday/bff-migrate')),
    ]);
  });

  test('-가 없는 Pod의 이름은 그대로 견준다', () => {
    const pod = { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'webs', namespace: 'tooday' }, spec: {} };
    expect(run({ extra: pod })).toEqual(failed(differs('Pod tooday/webs', dnsRoutes)));
  });
});

describe('웹이 부르는 BFF 주소(BFF_INTERNAL_URL)', () => {
  const unreachable = (address: string, name: string, containerPort: string) =>
    `BFF_INTERNAL_URL ${address}: http 주소의 Service가 ${bffRoute}로 이어지고, Service의 포트와 컨테이너의 포트가 같아야 한다` +
    `(지금: Service ${name}, 컨테이너 포트 ${containerPort})`;

  test.each<[string, Fields]>([
    ['숫자 targetPort', { port: 3002, targetPort: 3002 }],
    ['targetPort 없음', { port: 3002 }],
  ])('컨테이너 포트로 이어지면 통과한다: %s', (_label, port) => {
    expect(run({ service: service(port) }).exitCode).toBe(0);
  });

  test.each<[string, Fields, string]>([
    ['주소에 포트가 없다', { webConfig: webConfig('http://bff') }, unreachable('http://bff', 'tooday/bff', '없음')],
    [
      '주소의 포트가 Service에 없다',
      { webConfig: webConfig('http://bff:3000') },
      unreachable('http://bff:3000', 'tooday/bff', '없음'),
    ],
    ['https 주소다', { webConfig: webConfig('https://bff:3002') }, unreachable('https://bff:3002', 'tooday/bff', '3002')],
    ['주소의 Service가 없다', { webConfig: webConfig('http://api:3002') }, unreachable('http://api:3002', '없음', '없음')],
    [
      'Service의 포트가 80이다',
      { webConfig: webConfig('http://bff'), service: service({ port: 80, targetPort: 'http' }) },
      unreachable('http://bff', 'tooday/bff', '3002'),
    ],
    [
      'Service만 80으로 돌아갔다',
      { service: service({ port: 80, targetPort: 'http' }) },
      unreachable('http://bff:3002', 'tooday/bff', '없음'),
    ],
    [
      'targetPort의 이름이 컨테이너에 없다',
      { service: service({ port: 3002, targetPort: 'web' }) },
      unreachable('http://bff:3002', 'tooday/bff', '없음'),
    ],
    [
      'Service가 규칙과 다른 Pod를 고른다',
      { service: service({ port: 3002 }, { [nameLabel]: 'bff-migrate' }) },
      unreachable('http://bff:3002', 'tooday/bff', '3002'),
    ],
  ])('%s', (_label, changes, message) => {
    expect(run(changes)).toEqual(failed(message));
  });

  test('컨테이너의 포트만 바뀌었다', () => {
    const containers = [{ name: 'bff', ports: [{ name: 'http', containerPort: 3001 }] }];
    expect(run({ bff: workload('apps/v1', 'Deployment', 'bff', { [nameLabel]: 'bff' }, { containers }) })).toEqual(
      failed(unreachable('http://bff:3002', 'tooday/bff', '3001')),
    );
  });

  const places = (count: number) => failed(`${web}: BFF_INTERNAL_URL을 한 곳에서 받아야 한다(지금: ${count}곳)`);
  const override = { env: [{ name: 'BFF_INTERNAL_URL', value: 'http://bff' }] };

  test('웹이 주소를 받지 못한다', () => {
    expect(run({ webConfig: undefined })).toEqual(places(0));
    expect(run({ web: webDeployment(webPod({ envFrom: [] })) })).toEqual(places(0));
    expect(run({ web: webDeployment(webPod({ envFrom: [{ ...configRef('web-config-abc'), prefix: 'X_' }] })) })).toEqual(
      places(0),
    );
  });

  test('웹이 주소를 두 곳에서 받는다', () => {
    expect(run({ web: webDeployment(webPod(override)) })).toEqual(places(2));
    const envFrom = [configRef('web-config-abc'), configRef('other')];
    expect(run({ web: webDeployment(webPod({ envFrom })), other: webConfig('http://bff', 'other') })).toEqual(places(2));
  });

  test('컨테이너의 env만 있으면 그 값을 본다', () => {
    expect(run({ web: webDeployment(webPod({ ...override, envFrom: [] })) })).toEqual(
      failed(unreachable('http://bff', 'tooday/bff', '없음')),
    );
  });

  test('웹이 받지 않는 ConfigMap의 주소는 보지 않는다', () => {
    expect(run({ other: webConfig('http://bff', 'other') }).exitCode).toBe(0);
  });
});

test('폴더를 주지 않으면 실패한다', () => {
  const { exitCode, stdout } = Bun.spawnSync([process.execPath, script, join(workDir, 'rendered-1.yaml')]);
  expect(stdout.toString()).toContain('deploy/k8s/operations');
  expect(exitCode).toBe(1);
});
