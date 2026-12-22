import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

const schemaNode = v.variant('type', [
  v.object({ type: v.literal('object'), entries: v.record(v.string(), v.unknown()) }),
  v.object({ type: v.picklist(['optional', 'nullable']), wrapped: v.unknown() }),
  v.object({ type: v.literal('variant'), options: v.array(v.unknown()) }),
  v.object({ type: v.literal('string') }),
  v.object({ type: v.picklist(['number', 'picklist', 'literal']) }),
]);

interface TextField {
  path: string;
  schema: v.GenericSchema<string>;
}

function textFields(path: string, schema: unknown): TextField[] {
  const node = v.parse(schemaNode, schema);
  switch (node.type) {
    case 'object':
      return Object.entries(node.entries).flatMap(([key, entry]) => textFields(`${path}.${key}`, entry));
    case 'optional':
    case 'nullable':
      return textFields(path, node.wrapped);
    case 'variant':
      return node.options.flatMap((option) => textFields(path, option));
    case 'string':
      return [{ path, schema: schema as v.GenericSchema<string> }];
    case 'number':
    case 'picklist':
    case 'literal':
      return [];
  }
}

const TEXTS_WITH_NUL = Array.from({ length: 257 }, (_, length) => `${'a'.repeat(length)}\u0000`);

function pathsAcceptingNul(fields: TextField[]): string[] {
  return fields.filter(({ schema }) => TEXTS_WITH_NUL.some((text) => v.is(schema, text))).map(({ path }) => path);
}

describe('라우터 전체의 글자 칸 (T247)', () => {
  it('U+0000을 받는 칸은 해시로만 쓰는 칸뿐이다 — 저장하거나 찾는 칸은 storableTextSchema로 시작한다', () => {
    const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<
      string,
      { _def: { inputs: unknown[] } }
    >;
    const fields = Object.entries(procedures).flatMap(([path, { _def }]) =>
      _def.inputs.flatMap((input) => textFields(path, input)),
    );

    expect(pathsAcceptingNul(fields)).toEqual([
      'auth.signup.password',
      'auth.login.password',
      'auth.refresh.refreshToken',
      'auth.logout.refreshToken',
      'auth.changePassword.currentPassword',
      'auth.changePassword.newPassword',
      'auth.deleteAccount.password',
    ]);
  });

  it('감싼 모양과 길이 제한에 상관없이 찾고, 모르는 스키마 종류는 건너뛰지 않고 던진다', () => {
    const short = v.pipe(v.string(), v.maxLength(3));
    const long = v.pipe(v.string(), v.minLength(200));
    const input = v.optional(
      v.object({
        short: v.optional(v.nullable(short)),
        scope: v.variant('kind', [v.object({ kind: v.literal('a'), long }), v.object({ kind: v.literal('b') })]),
      }),
    );

    expect(pathsAcceptingNul(textFields('input', input))).toEqual(['input.short', 'input.scope.long']);
    expect(() => textFields('input', v.object({ tags: v.array(v.string()) }))).toThrow('"array"');
  });
});
