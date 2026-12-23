import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Fields = Record<string, unknown>;

export type ResourceKind = { readonly apiVersion: string; readonly kind: string };

export const fields = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;

export const isKind = (resource: Fields, { apiVersion, kind }: ResourceKind): boolean =>
  resource.apiVersion === apiVersion && resource.kind === kind;

export const metadataOf = (resource: Fields): Fields => fields(resource.metadata) ?? {};

export const nameOf = (resource: Fields): string => {
  const { namespace, name, generateName } = metadataOf(resource);
  const ownName = String(name ?? generateName);
  return namespace === undefined ? ownName : `${String(namespace)}/${ownName}`;
};

export const renderedManifestArgument = (): string => {
  const input = process.argv[2];
  if (input === undefined) {
    console.log('::error::렌더한 매니페스트(kustomize build 출력) 파일 경로를 인자로 준다');
    process.exit(1);
  }
  return input;
};

export const parseResources = (yaml: string): Fields[] => {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(yaml);
  } catch (error) {
    throw new Error(`YAML로 읽을 수 없다: ${(error as Error).message}`);
  }
  const documents = Array.isArray(parsed) ? parsed : [parsed];
  return documents.map(fields).filter((resource) => resource !== undefined);
};

export const readResources = (file: string): Fields[] => parseResources(readFileSync(file, 'utf8'));

export const readDirectory = (directory: string): readonly Fields[] =>
  [...new Bun.Glob('**/*').scanSync({ cwd: directory, dot: true })]
    .sort()
    .flatMap((file) => readResources(join(directory, file)));
