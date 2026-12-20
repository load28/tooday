import { readFileSync } from 'node:fs';

export type Fields = Record<string, unknown>;

export const fields = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;

export const metadataOf = (resource: Fields): Fields => fields(resource.metadata) ?? {};

export const nameOf = (resource: Fields): string => {
  const { namespace, name } = metadataOf(resource);
  return namespace === undefined ? String(name) : `${String(namespace)}/${String(name)}`;
};

export const renderedManifestArgument = (): string => {
  const input = process.argv[2];
  if (input === undefined) {
    console.log('::error::렌더한 매니페스트(kustomize build 출력) 파일 경로를 인자로 준다');
    process.exit(1);
  }
  return input;
};

export const readResources = (file: string): Fields[] => {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`YAML로 읽을 수 없다: ${(error as Error).message}`);
  }
  const documents = Array.isArray(parsed) ? parsed : [parsed];
  return documents.map(fields).filter((resource) => resource !== undefined);
};
