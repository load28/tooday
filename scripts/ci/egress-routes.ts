import { unexpectedKeys, widen } from './argocd-application.ts';
import { type Fields, fields, isKind, metadataOf, nameOf, type ResourceKind } from './rendered-manifest.ts';

export type EgressPolicy = {
  readonly name: string;
  readonly namespace: unknown;
  readonly everyPod: boolean;
  readonly selects: (podLabels: Fields) => boolean;
  readonly routes: readonly string[];
};

const networkPolicy: ResourceKind = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' };

const shown = (value: unknown): string => (value === undefined ? '없음' : JSON.stringify(value));

const objectOf = (value: unknown, keys: readonly string[], at: string): Fields => {
  const found = fields(value);
  if (found !== undefined && unexpectedKeys(found, keys).length === 0) return found;
  throw new Error(`${at}: 키가 ${keys.join(', ')} 안에 있는 객체여야 한다(지금: ${shown(value)}) — ${widen}`);
};

const listOf = (value: unknown, at: string): readonly unknown[] => {
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  throw new Error(`${at}: 배열이어야 한다(지금: ${shown(value)})`);
};

const selectorOf = (value: unknown, at: string) => {
  const { matchLabels = {}, matchExpressions } = objectOf(value, ['matchLabels', 'matchExpressions'], at);
  const labels = fields(matchLabels);
  if (labels === undefined) throw new Error(`${at}.matchLabels: 객체여야 한다(지금: ${shown(matchLabels)})`);
  const expressions = listOf(matchExpressions, `${at}.matchExpressions`).map((expression, index) => {
    const where = `${at}.matchExpressions[${index}]`;
    const { key, operator, values } = objectOf(expression, ['key', 'operator', 'values'], where);
    if (operator === 'In' && Array.isArray(values)) return { key: String(key), values };
    throw new Error(`${where}: operator가 In이고 values가 배열이어야 한다(지금: ${shown(expression)}) — ${widen}`);
  });
  return { labels, expressions };
};

export const selectorMatcher = (selector: unknown, at: string): ((podLabels: Fields) => boolean) => {
  const { labels, expressions } = selectorOf(selector, at);
  return (podLabels) =>
    Object.entries(labels).every(([key, value]) => podLabels[key] === value) &&
    expressions.every(({ key, values }) => values.includes(podLabels[key]));
};

const selectorText = (selector: unknown, at: string): string => {
  const { labels, expressions } = selectorOf(selector, at);
  const parts = [
    ...Object.entries(labels).map(([key, value]) => `${key}=${String(value)}`),
    ...expressions.map(({ key, values }) => `${key} in (${values.join('|')})`),
  ];
  return parts.join(',') || '전부';
};

export const podRoute = (podSelector: unknown, port: string): string => `Pod ${selectorText(podSelector, 'podSelector')}:${port}`;

const peerText = (peer: unknown, vpcBlock: unknown, at: string): string => {
  const { ipBlock, namespaceSelector, podSelector } = objectOf(peer, ['ipBlock', 'namespaceSelector', 'podSelector'], at);
  if (ipBlock !== undefined) return Bun.deepEquals(peer, { ipBlock: vpcBlock }) ? 'VPC 대역' : shown(peer);
  const pods = podSelector === undefined ? '전부' : selectorText(podSelector, `${at}.podSelector`);
  if (namespaceSelector === undefined) return `Pod ${pods}`;
  return `Pod ${selectorText(namespaceSelector, `${at}.namespaceSelector`)}/${pods}`;
};

const portText = (value: unknown, at: string): string => {
  const { port, endPort, protocol = 'TCP' } = objectOf(value, ['port', 'endPort', 'protocol'], at);
  return `${port === undefined ? '모든 포트' : shown(port)}${endPort === undefined ? '' : `-${shown(endPort)}`}/${String(protocol)}`;
};

const routesOf = (value: unknown, vpcBlock: unknown, at: string): readonly string[] => {
  const rule = objectOf(value, ['to', 'ports'], at);
  const peers = listOf(rule.to, `${at}.to`).map((peer, index) => peerText(peer, vpcBlock, `${at}.to[${index}]`));
  const ports = listOf(rule.ports, `${at}.ports`).map((port, index) => portText(port, `${at}.ports[${index}]`));
  return (peers.length > 0 ? peers : ['모든 곳']).flatMap((peer) =>
    (ports.length > 0 ? ports : ['모든 포트']).map((port) => `${peer}:${port}`),
  );
};

const policyTypesOf = (value: unknown, at: string): readonly unknown[] => {
  const types = listOf(value, at);
  if (types.length > 0 && types.every((type) => type === 'Ingress' || type === 'Egress')) return types;
  throw new Error(
    `${at}: Ingress, Egress 가운데 하나 이상을 적어야 한다(지금: ${shown(value)}) — 적지 않으면 egress가 있는지에 따라 막는 방향이 달라진다`,
  );
};

const vpcBlockOf = (policies: readonly Fields[]): unknown => {
  const blocks = policies
    .filter((policy) => metadataOf(policy).name === 'bff-ingress')
    .flatMap((policy) => listOf(fields(policy.spec)?.ingress, 'bff-ingress의 ingress'))
    .flatMap((rule) => listOf(fields(rule)?.from, 'bff-ingress의 from'))
    .map((peer) => fields(peer)?.ipBlock)
    .filter((ipBlock) => ipBlock !== undefined);
  if (blocks.length === 1) return blocks[0];
  throw new Error(`NetworkPolicy bff-ingress: VPC 대역을 여는 ipBlock이 하나여야 한다(지금: ${shown(blocks)})`);
};

export const egressPolicies = (resources: readonly Fields[]): readonly EgressPolicy[] => {
  const policies = resources.filter((resource) => isKind(resource, networkPolicy));
  const vpcBlock = vpcBlockOf(policies);
  return policies.flatMap((policy) => {
    const at = `NetworkPolicy ${nameOf(policy)} spec`;
    const { podSelector, policyTypes, egress } = objectOf(policy.spec, ['podSelector', 'policyTypes', 'ingress', 'egress'], at);
    if (!policyTypesOf(policyTypes, `${at}.policyTypes`).includes('Egress')) return [];
    return [
      {
        name: nameOf(policy),
        namespace: metadataOf(policy).namespace,
        everyPod: Bun.deepEquals(podSelector, {}),
        selects: selectorMatcher(podSelector, `${at}.podSelector`),
        routes: listOf(egress, `${at}.egress`).flatMap((rule, index) => routesOf(rule, vpcBlock, `${at}.egress[${index}]`)),
      },
    ];
  });
};
