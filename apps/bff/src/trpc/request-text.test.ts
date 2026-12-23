import { describe, expect, it } from 'bun:test';
import { storableTextSchema } from '@tooday/shared';
import * as v from 'valibot';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

const NUL_FREE_FORMATS = [
  { schema: v.pipe(v.string(), v.uuid()), value: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b' },
  { schema: v.pipe(v.string(), v.isoDate()), value: '2026-01-01' },
  { schema: v.pipe(v.string(), v.isoTime()), value: '09:00' },
];

const nulFreeFormat = v.object({ type: v.picklist(NUL_FREE_FORMATS.map(({ schema }) => schema.pipe[1].type)) });
const pipedSchema = v.object({ pipe: v.tupleWithRest([v.unknown()], v.unknown()) });

function isNulFree(schema: unknown): boolean {
  if (schema === storableTextSchema) return true;
  if (!v.is(pipedSchema, schema)) return false;
  const [first, ...actions] = schema.pipe;
  return isNulFree(first) || actions.some((action) => v.is(nulFreeFormat, action));
}

const schemaNode = v.variant('type', [
  v.object({ type: v.literal('object'), entries: v.record(v.string(), v.unknown()) }),
  v.object({ type: v.picklist(['optional', 'nullable']), wrapped: v.unknown() }),
  v.object({ type: v.literal('variant'), options: v.array(v.unknown()) }),
  v.object({ type: v.literal('string') }),
  v.object({ type: v.picklist(['number', 'picklist', 'literal']) }),
]);

function textFieldsWithoutContract(path: string, schema: unknown): string[] {
  const node = v.parse(schemaNode, schema);
  switch (node.type) {
    case 'object':
      return Object.entries(node.entries).flatMap(([key, entry]) => textFieldsWithoutContract(`${path}.${key}`, entry));
    case 'optional':
    case 'nullable':
      return textFieldsWithoutContract(path, node.wrapped);
    case 'variant':
      return node.options.flatMap((option) => textFieldsWithoutContract(path, option));
    case 'string':
      return isNulFree(schema) ? [] : [path];
    case 'number':
    case 'picklist':
    case 'literal':
      return [];
  }
}

describe('라우터 전체의 글자 칸 (T247)', () => {
  it('해시로만 쓰는 칸을 뺀 모든 글자 칸은 storableTextSchema로 시작하거나 id·날짜·시각의 형식을 확인한다', () => {
    const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<
      string,
      { _def: { inputs: unknown[] } }
    >;

    expect(
      Object.entries(procedures).flatMap(([path, { _def }]) =>
        _def.inputs.flatMap((input) => textFieldsWithoutContract(path, input)),
      ),
    ).toEqual([
      'auth.signup.password',
      'auth.login.password',
      'auth.refresh.refreshToken',
      'auth.refresh.refreshKey',
      'auth.logout.refreshToken',
      'auth.changePassword.currentPassword',
      'auth.changePassword.newPassword',
      'auth.deleteAccount.password',
    ]);
  });

  it('계약 없는 칸은 감싼 모양, 길이, 다른 형식에 상관없이 찾는다', () => {
    const input = v.optional(
      v.object({
        plain: v.optional(v.nullable(v.string())),
        short: v.pipe(v.string(), v.maxLength(3)),
        long: v.pipe(v.string(), v.minLength(300)),
        url: v.pipe(v.string(), v.url()),
        prefix: v.pipe(v.string(), v.startsWith('https://')),
        pattern: v.pipe(v.string(), v.regex(/^#\S+/)),
        scope: v.variant('kind', [v.object({ kind: v.literal('a'), text: v.string() }), v.object({ kind: v.literal('b') })]),
        contract: storableTextSchema,
        contractUrl: v.pipe(v.pipe(storableTextSchema, v.trim()), v.url()),
        id: v.pipe(v.string(), v.uuid(), v.toLowerCase()),
      }),
    );

    expect(textFieldsWithoutContract('input', input)).toEqual([
      'input.plain',
      'input.short',
      'input.long',
      'input.url',
      'input.prefix',
      'input.pattern',
      'input.scope.text',
    ]);
  });

  it('모르는 스키마 종류는 건너뛰지 않고 던진다', () => {
    expect(() => textFieldsWithoutContract('input', v.object({ tags: v.array(v.string()) }))).toThrow('"array"');
  });

  it.each(NUL_FREE_FORMATS)('계약 대신 인정하는 형식은 U+0000을 거부한다: $value', ({ schema, value }) => {
    expect(v.is(schema, value)).toBe(true);
    const withNul = [`\u0000${value}`, `${value.slice(0, 3)}\u0000${value.slice(3)}`, `${value}\u0000`, `${value}\n\u0000`];
    expect(withNul.filter((text) => v.is(schema, text))).toEqual([]);
  });
});
