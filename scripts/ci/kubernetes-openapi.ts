import { createHash } from 'node:crypto';
import type { KubernetesOpenApiSource } from './pinned-kubernetes-openapi.ts';
import { type Fields, fields } from './rendered-manifest.ts';

export type PodSchema = { readonly podSpec: readonly string[]; readonly container: readonly string[] };

const patchPattern = /^(0|[1-9][0-9]*)$/;

export const tagErrors = ({ kubernetesVersion, tag }: Pick<KubernetesOpenApiSource, 'kubernetesVersion' | 'tag'>): string[] => {
  const prefix = `v${kubernetesVersion}.`;
  if (tag.startsWith(prefix) && patchPattern.test(tag.slice(prefix.length))) return [];
  return [
    `tag가 정확히 ${prefix}<패치 번호> 꼴이어야 한다(지금: ${JSON.stringify(tag)}) — 쿠버네티스 ${kubernetesVersion}의 릴리스 태그를 가리킨다`,
  ];
};

export const openApiSource = ({ tag, path }: Pick<KubernetesOpenApiSource, 'tag' | 'path'>): string =>
  `kubernetes ${tag} ${path}`;

export const openApiUrl = ({ tag, path }: Pick<KubernetesOpenApiSource, 'tag' | 'path'>): string =>
  `https://raw.githubusercontent.com/kubernetes/kubernetes/${tag}/${path}`;

export const digestError = (expected: string, content: Uint8Array): string | undefined => {
  const actual = createHash('sha256').update(content).digest('hex');
  return actual === expected ? undefined : `sha256이 정확히 ${expected}이어야 한다(지금: ${actual})`;
};

const shown = (value: unknown): string => (value === undefined ? '없음' : JSON.stringify(value));

const schemaNames = { podSpec: 'io.k8s.api.core.v1.PodSpec', container: 'io.k8s.api.core.v1.Container' } as const;

type Keys = { readonly keys: readonly string[] } | { readonly error: string };

const propertyKeys = (schemas: Fields | undefined, name: string): Keys => {
  const at = `components.schemas["${name}"]`;
  const schema = fields(schemas?.[name]);
  if (schema === undefined) return { error: `${at}가 객체여야 한다(지금: ${shown(schemas?.[name])})` };
  const properties = fields(schema.properties);
  if (properties === undefined || Object.keys(properties).length === 0) {
    return { error: `${at}.properties가 비어 있지 않은 객체여야 한다(지금: ${shown(schema.properties)})` };
  }
  return { keys: Object.keys(properties) };
};

export const readPodSchema = (openapi: unknown): { readonly schema: PodSchema } | { readonly errors: readonly string[] } => {
  const schemas = fields(fields(fields(openapi)?.components)?.schemas);
  const podSpec = propertyKeys(schemas, schemaNames.podSpec);
  const container = propertyKeys(schemas, schemaNames.container);
  if ('keys' in podSpec && 'keys' in container) return { schema: { podSpec: podSpec.keys, container: container.keys } };
  return { errors: [podSpec, container].flatMap((result) => ('error' in result ? [result.error] : [])) };
};
