import type { Read } from './markdown-table.ts';
import { type Fields, fields } from './rendered-manifest.ts';

export type Minor = { readonly major: number; readonly minor: number };
export type ImageTag = { readonly tag: string; readonly digest: string; readonly minor: Minor };
export type ImageTagRule = { readonly path: readonly string[]; readonly product: string; readonly reason: string };

const imageTagPattern = /^(v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))@sha256:([0-9a-f]{64})$/;

const hasOnlyPath = (value: unknown, [key, ...rest]: readonly string[]): boolean => {
  if (key === undefined) return true;
  const object = fields(value);
  return object !== undefined && Object.keys(object).length === 1 && key in object && hasOnlyPath(object[key], rest);
};

const valueAt = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((parent, key) => fields(parent)?.[key], value);

export const readOnlyImageTag = (documents: readonly Fields[], { path, product, reason }: ImageTagRule): Read<ImageTag> => {
  const [values, ...otherDocuments] = documents;
  if (values === undefined || otherDocuments.length > 0) {
    return { error: `객체 문서가 정확히 하나여야 한다(지금: ${documents.length}개)` };
  }
  const name = path.join('.');
  if (!hasOnlyPath(values, path)) {
    return { error: `values가 정확히 ${name} 하나만 가져야 한다(지금: ${JSON.stringify(values)}) — ${reason}` };
  }
  const value = valueAt(values, path);
  const match = typeof value === 'string' ? imageTagPattern.exec(value) : null;
  const [, tag, major, minor, digest] = match ?? [];
  return tag === undefined || digest === undefined
    ? {
        error: `${name}가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 ${product} 릴리스 태그와 다이제스트여야 한다(지금: ${JSON.stringify(value)})`,
      }
    : { value: { tag, digest, minor: { major: Number(major), minor: Number(minor) } } };
};
