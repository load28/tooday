import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  NATIVE_ERROR_CODES,
  NATIVE_PROTOCOL,
  type NativeMethod,
  nativeAnswerSchema,
  nativeMethods,
  webEvents,
} from './native-bridge';
import examples from './native-bridge.examples.json';

const jsonrpc = v.literal('2.0');
const requestSchema = v.strictObject({
  jsonrpc,
  id: v.string(),
  method: v.picklist(Object.keys(nativeMethods) as NativeMethod[]),
  params: v.unknown(),
});
const eventSchema = v.strictObject({
  jsonrpc,
  method: v.picklist(Object.keys(webEvents) as (keyof typeof webEvents)[]),
  params: v.unknown(),
});
const errorAnswerSchema = nativeAnswerSchema.options[1];

const requests = examples.requests.map(({ message, answers }) => ({ message: v.parse(requestSchema, message), answers }));
const events = examples.events.map((event) => v.parse(eventSchema, event));

function expectExact(schema: v.GenericSchema, value: unknown) {
  expect(v.parse(schema, value)).toStrictEqual(value);
}

function choices(name: string, schema: { entries: v.ObjectEntries }) {
  return Object.entries(schema.entries).flatMap(([field, entry]) =>
    'options' in entry ? (entry.options as string[]).map((option) => `${name}.${field}=${option}`) : [],
  );
}

function usedChoices(name: string, schema: { entries: v.ObjectEntries }, value: unknown) {
  const fields = v.parse(v.record(v.string(), v.unknown()), value);
  return Object.entries(schema.entries).flatMap(([field, entry]) =>
    'options' in entry ? [`${name}.${field}=${fields[field]}`] : [],
  );
}

describe('네이티브 브리지의 예시 (T417)', () => {
  it.each(requests)('요청과 답이 계약으로 남김없이 풀린다: $message.method', ({ message, answers }) => {
    const { params, result } = nativeMethods[message.method];
    expectExact(params, message.params);
    expect(answers).not.toBeEmpty();
    for (const answer of answers) {
      expectExact(nativeAnswerSchema, answer);
      expectExact(result, answer.result);
      expect(answer.id).toBe(message.id);
    }
  });

  it.each(events)('이벤트가 계약으로 남김없이 풀린다: $method', ({ method, params }) => {
    expectExact(webEvents[method], params);
  });

  it.each(examples.errors)('오류 답이 계약으로 남김없이 풀린다: $error.message', (answer) => {
    expectExact(nativeAnswerSchema, answer);
  });

  it('메서드, 이벤트, 오류 코드가 빠짐없이 나온다', () => {
    expect(new Set(requests.map(({ message }) => message.method as string))).toEqual(new Set(Object.keys(nativeMethods)));
    expect(new Set(events.map(({ method }) => method as string))).toEqual(new Set(Object.keys(webEvents)));
    const errors = examples.errors.map((answer) => v.parse(errorAnswerSchema, answer).error);
    expect(Object.fromEntries(errors.map(({ code, message }) => [message, code]))).toEqual(NATIVE_ERROR_CODES);
  });

  it('고를 수 있는 값이 빠짐없이 나온다', () => {
    const declared = Object.entries(nativeMethods).flatMap(([method, { params, result }]) => [
      ...choices(`${method}.params`, params),
      ...choices(`${method}.result`, result),
    ]);
    const used = requests.flatMap(({ message, answers }) => {
      const { params, result } = nativeMethods[message.method];
      return [
        ...usedChoices(`${message.method}.params`, params, message.params),
        ...answers.flatMap((answer) => usedChoices(`${message.method}.result`, result, answer.result)),
      ];
    });
    expect(declared).not.toBeEmpty();
    expect(new Set(used)).toEqual(new Set(declared));
  });

  it('연결 예시는 지금 프로토콜과, initialize를 뺀 모든 메서드를 능력으로 알린다', () => {
    const connections = requests.filter(({ message }) => message.method === 'initialize');
    for (const { message, answers } of connections) {
      expect(message.params).toEqual({ protocol: NATIVE_PROTOCOL });
      for (const { result } of answers) {
        const { protocol, capabilities } = v.parse(nativeMethods.initialize.result, result);
        expect(protocol).toBe(NATIVE_PROTOCOL);
        expect(new Set(['initialize', ...capabilities])).toEqual(new Set(Object.keys(nativeMethods)));
      }
    }
  });
});

describe('네이티브 브리지의 답 (T417)', () => {
  it.each(examples.tolerated.answers)('모르는 칸이 든 답도 받는다: $method', ({ method, message }) => {
    const { result } = nativeMethods[v.parse(requestSchema.entries.method, method)];
    const answer = v.parse(nativeAnswerSchema, message);
    const known = v.parse(result, answer.result);
    expect(message.result).toMatchObject(known);
    expect(known).not.toEqual(message.result);
  });

  it('모르는 능력을 버리지 않고 받는다', () => {
    const connections = examples.tolerated.answers.filter(({ method }) => method === 'initialize');
    const capabilities = connections.flatMap(
      ({ message }) => v.parse(nativeMethods.initialize.result, message.result).capabilities,
    );
    expect(capabilities.filter((name) => !(name in nativeMethods))).toEqual(['future.method']);
  });

  it('모르는 오류 코드도 받는다', () => {
    expectExact(nativeAnswerSchema, { jsonrpc: '2.0', id: '1', error: { code: 99, message: 'future' } });
  });

  it.each([
    ['result와 error가 모두 없다', { jsonrpc: '2.0', id: '1' }],
    ['result와 error가 함께 있다', { jsonrpc: '2.0', id: '1', result: {}, error: { code: 2, message: 'denied' } }],
    ['id가 없다', { jsonrpc: '2.0', result: {} }],
    ['버전이 다르다', { jsonrpc: '1.0', id: '1', result: {} }],
  ])('JSON-RPC 2.0의 답이 아니면 거절한다: %s', (_, answer) => {
    expect(v.is(nativeAnswerSchema, answer)).toBe(false);
  });
});
