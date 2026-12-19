import { type Fields, fields } from './rendered-manifest.ts';

export type Application = { readonly metadata: Fields; readonly spec: Fields } | { readonly error: string };

export const applicationOf = (resources: readonly Fields[]): Application => {
  const [application] = resources;
  if (application === undefined || resources.length !== 1) {
    return { error: `객체 문서가 정확히 하나여야 한다(지금: ${resources.length}개)` };
  }
  if (application.apiVersion !== 'argoproj.io/v1alpha1' || application.kind !== 'Application') {
    return {
      error: `apiVersion: argoproj.io/v1alpha1, kind: Application이어야 한다(지금: ${String(application.apiVersion)}, ${String(application.kind)})`,
    };
  }
  return { metadata: fields(application.metadata) ?? {}, spec: fields(application.spec) ?? {} };
};

export const widen = '검사를 넓히는 변경이 먼저 필요하다';

export const unexpectedKeys = (value: Fields, allowed: readonly string[]): string[] =>
  Object.keys(value).filter((key) => !allowed.includes(key));
