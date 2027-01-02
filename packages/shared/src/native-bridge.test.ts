import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  APP_TABS,
  drawsNativeTabs,
  NATIVE_ERROR_CODES,
  NATIVE_PROTOCOL,
  NATIVE_TABS_MARK,
  type NativeMethod,
  type NativeParams,
  type NativeToWebEvent,
  type NativeToWebParams,
  nativeAnswerSchema,
  nativeMethods,
  nativeRequestSchema,
  nativeToWebEventSchema,
  nativeToWebEvents,
  type WebToNativeEvent,
  webToNativeEventSchema,
  webToNativeEvents,
} from './native-bridge';
import examples from './native-bridge.examples.json';

const methodSchema = v.picklist(Object.keys(nativeMethods) as NativeMethod[]);
const eventNameSchema = v.picklist(Object.keys(webToNativeEvents) as WebToNativeEvent[]);

const requests = examples.requests.map(({ message, answers }) => ({
  message,
  method: v.parse(methodSchema, message.method),
  answers,
}));
const events = examples.webToNativeEvents.map((message) => ({ message, name: v.parse(eventNameSchema, message.method) }));
const nativeEventNameSchema = v.picklist(Object.keys(nativeToWebEvents) as NativeToWebEvent[]);
const nativeEvents = examples.nativeToWebEvents.map((message) => ({
  message,
  name: v.parse(nativeEventNameSchema, message.method),
}));
const errorAnswerSchema = nativeAnswerSchema.options[1];

function expectExact(schema: v.GenericSchema, value: unknown) {
  expect(v.parse(schema, value)).toStrictEqual(value);
}

type MethodSchema = (typeof nativeMethods)[keyof typeof nativeMethods]['params' | 'result'];

function choiceFields(schema: MethodSchema) {
  const entries: v.ObjectEntries = 'entries' in schema ? schema.entries : {};
  return Object.entries(entries).flatMap(([field, entry]) =>
    'options' in entry ? [{ field, options: entry.options as string[] }] : [],
  );
}

function declaredChoices(name: string, schema: MethodSchema) {
  return choiceFields(schema).flatMap(({ field, options }) => options.map((option) => `${name}.${field}=${option}`));
}

function usedChoices(name: string, schema: MethodSchema, value: unknown) {
  const fields = v.parse(v.record(v.string(), v.unknown()), value);
  return choiceFields(schema).map(({ field }) => `${name}.${field}=${fields[field]}`);
}

describe('네이티브 브리지의 예시 (T417)', () => {
  it.each(requests)('요청과 답이 계약으로 남김없이 풀린다: $method', ({ message, method, answers }) => {
    const { params, result } = nativeMethods[method];
    expectExact(nativeRequestSchema, message);
    expectExact(params, message.params);
    expect(answers).not.toBeEmpty();
    for (const answer of answers) {
      expectExact(nativeAnswerSchema, answer);
      expectExact(result, answer.result);
      expect(answer.id).toBe(message.id);
    }
  });

  it.each(events)('이벤트가 계약으로 남김없이 풀린다: $name', ({ message, name }) => {
    expectExact(webToNativeEventSchema, message);
    expectExact(webToNativeEvents[name], message.params);
  });

  it.each(examples.errors)('오류 답이 계약으로 남김없이 풀린다: $name', ({ message }) => {
    expectExact(nativeAnswerSchema, message);
  });

  it('메서드, 이벤트, 오류 코드가 빠짐없이 나온다', () => {
    expect(new Set(requests.map(({ method }) => method as string))).toEqual(new Set(Object.keys(nativeMethods)));
    expect(new Set(events.map(({ name }) => name as string))).toEqual(new Set(Object.keys(webToNativeEvents)));
    const codes = examples.errors.map(({ name, message }) => [name, v.parse(errorAnswerSchema, message).error.code]);
    expect(Object.fromEntries(codes)).toEqual(NATIVE_ERROR_CODES);
  });

  it('고를 수 있는 값이 빠짐없이 나온다', () => {
    const declared = Object.entries(nativeMethods).flatMap(([method, { params, result }]) => [
      ...declaredChoices(`${method}.params`, params),
      ...declaredChoices(`${method}.result`, result),
    ]);
    const used = requests.flatMap(({ message, method, answers }) => {
      const { params, result } = nativeMethods[method];
      return [
        ...usedChoices(`${method}.params`, params, message.params),
        ...answers.flatMap((answer) => usedChoices(`${method}.result`, result, answer.result)),
      ];
    });
    expect(declared).not.toBeEmpty();
    expect(new Set(used)).toEqual(new Set(declared));
  });

  it('연결 예시는 지금 프로토콜과, initialize를 뺀 모든 메서드를 능력으로 알린다', () => {
    const connections = requests.filter(({ method }) => method === 'initialize');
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

describe('탭바와 뒤로 가기의 이벤트 (T474)', () => {
  it.each(nativeEvents)('앱이 웹에 보내는 이벤트가 계약으로 남김없이 풀린다: $name', ({ message, name }) => {
    expectExact(nativeToWebEventSchema, message);
    expectExact(nativeToWebEvents[name], message.params);
  });

  it('앱이 웹에 보내는 이벤트가 빠짐없이 나온다', () => {
    expect(new Set(nativeEvents.map(({ name }) => name as string))).toEqual(new Set(Object.keys(nativeToWebEvents)));
  });

  it('모든 탭이 chrome.changed와 tab.selected 예시에 나오고, 탭이 없는 화면도 나온다', () => {
    const tabsOf = (list: { method: string; params: unknown }[], method: string) =>
      new Set(list.filter((message) => message.method === method).map(({ params }) => (params as { tab: unknown }).tab));
    expect(tabsOf(examples.webToNativeEvents, 'chrome.changed')).toEqual(new Set([...APP_TABS, null]));
    expect(tabsOf(examples.nativeToWebEvents, 'tab.selected')).toEqual(new Set(APP_TABS));
  });

  it('모르는 칸이 든 이벤트도 받는다', () => {
    expect(v.is(nativeToWebEvents['tab.selected'], { tab: 'today', futureField: true })).toBe(true);
    expect(v.is(webToNativeEvents['chrome.changed'], { tab: null, sheetOpen: false, canGoBack: false, futureField: 1 })).toBe(
      true,
    );
  });

  it.each([
    ['모르는 탭', 'tab.selected', { tab: 'settings' }],
    ['탭이 없음', 'tab.selected', {}],
    ['음수 높이', 'layout.changed', { tabBarHeight: -1 }],
    ['무한 높이', 'layout.changed', { tabBarHeight: Number.POSITIVE_INFINITY }],
    ['숫자가 아닌 높이', 'layout.changed', { tabBarHeight: Number.NaN }],
    ['글자 높이', 'layout.changed', { tabBarHeight: '49' }],
    ['칸이 든 back.pressed', 'back.pressed', { any: 1 }],
  ] as const)('받지 않을 이벤트를 거절한다: %s', (_, name, params) => {
    expect(v.is(nativeToWebEvents[name], params)).toBe(false);
  });

  it.each([
    ['모르는 탭', { tab: 'settings', sheetOpen: false, canGoBack: false }],
    ['tab이 없음', { sheetOpen: false, canGoBack: false }],
    ['tab이 undefined', { tab: undefined, sheetOpen: false, canGoBack: false }],
    ['sheetOpen이 없음', { tab: null, canGoBack: false }],
    ['sheetOpen이 글자', { tab: null, sheetOpen: 'false', canGoBack: false }],
    ['canGoBack이 없음', { tab: null, sheetOpen: false }],
    ['canGoBack이 숫자', { tab: null, sheetOpen: false, canGoBack: 0 }],
  ])('받지 않을 chrome.changed를 거절한다: %s', (_, params) => {
    expect(v.is(webToNativeEvents['chrome.changed'], params)).toBe(false);
  });

  it('tab.selected의 탭은 null일 수 없다', () => {
    expect(v.is(nativeToWebEvents['tab.selected'], { tab: null })).toBe(false);
  });

  it('initialize의 답은 탭바 높이를 실을 수 있고, 싣지 않아도 된다', () => {
    const { result } = nativeMethods.initialize;
    expect(v.is(result, { protocol: 1, capabilities: [], tabBarHeight: 49 })).toBe(true);
    expect(v.is(result, { protocol: 1, capabilities: [] })).toBe(true);
    for (const tabBarHeight of [-1, Number.NaN, Number.POSITIVE_INFINITY, '49', null]) {
      expect(v.is(result, { protocol: 1, capabilities: [], tabBarHeight })).toBe(false);
    }
  });

  it('id가 든 메시지는 앱이 보낸 이벤트가 아니다', () => {
    expect(v.is(nativeToWebEventSchema, { jsonrpc: '2.0', id: '1', method: 'back.pressed', params: {} })).toBe(false);
  });

  it('back.pressed에 칸을 넣으면 컴파일되지 않는다', () => {
    // @ts-expect-error
    const params: NativeToWebParams<'back.pressed'> = { any: 1 };
    expect(v.is(nativeToWebEvents['back.pressed'], params)).toBe(false);
  });
});

describe('앱이 탭바를 그리는 표시 (T474)', () => {
  it('User-Agent 끝의 표시가 지금 버전이면 앱이 탭바를 그린다', () => {
    expect(NATIVE_TABS_MARK).toBe('TooDayTabs/1');
    expect(drawsNativeTabs('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/1')).toBe(true);
    expect(drawsNativeTabs('TooDayTabs/1')).toBe(true);
  });

  it.each([
    ['표시가 없다', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15'],
    ['버전이 다르다', 'Mozilla/5.0 TooDayTabs/2'],
    ['버전이 지금 버전으로 시작한다', 'Mozilla/5.0 TooDayTabs/10'],
    ['버전 앞에 0이 있다', 'Mozilla/5.0 TooDayTabs/01'],
    ['표시가 끝이 아니다', 'Mozilla/5.0 TooDayTabs/1 Safari/605.1.15'],
    ['끝에 공백이 있다', 'Mozilla/5.0 TooDayTabs/1 '],
    ['다른 이름에 붙었다', 'Mozilla/5.0 XTooDayTabs/1'],
    ['빈 문자열', ''],
  ])('%s면 웹이 탭바를 그린다', (_, userAgent) => {
    expect(drawsNativeTabs(userAgent)).toBe(false);
  });
});

describe('네이티브 브리지의 빈 params (T417)', () => {
  it('칸을 넣으면 컴파일되지 않고, 값으로도 거절한다', () => {
    // @ts-expect-error
    const params: NativeParams<'session.renew'> = { any: 1 };
    expect(v.is(nativeMethods['session.renew'].params, params)).toBe(false);
  });

  it('session.end도 칸을 넣으면 컴파일되지 않고, 값으로도 거절한다 (T428)', () => {
    // @ts-expect-error
    const params: NativeParams<'session.end'> = { any: 1 };
    expect(v.is(nativeMethods['session.end'].params, params)).toBe(false);
  });
});

describe('네이티브 브리지의 답 (T417)', () => {
  it.each(examples.tolerated.answers)('모르는 것이 든 답도 받는다: $method, $reason', ({ method, message }) => {
    const { result } = nativeMethods[v.parse(methodSchema, method)];
    const answer = v.parse(nativeAnswerSchema, message);
    const known = answer.error ? answer : { ...answer, result: v.parse(result, answer.result) };
    expect(message as object).toMatchObject(known);
    expect(message as object).not.toEqual(known);
  });

  it.each(requests)('어느 메서드의 result든 모르는 칸을 받는다: $method', ({ method, answers }) => {
    for (const { result } of answers) {
      expect(v.is(nativeMethods[method].result, { ...result, futureField: true })).toBe(true);
    }
  });

  it('모르는 능력을 버리지 않고 받는다', () => {
    const connections = examples.tolerated.answers.filter(({ method }) => method === 'initialize');
    const capabilities = connections.flatMap(
      ({ message }) => v.parse(nativeMethods.initialize.result, v.parse(nativeAnswerSchema, message).result).capabilities,
    );
    expect(capabilities.filter((name) => !(name in nativeMethods))).toEqual(['future.method']);
  });

  it('모르는 오류 코드도 받는다', () => {
    expectExact(nativeAnswerSchema, { jsonrpc: '2.0', id: '1', error: { code: 99, message: 'future' } });
  });

  it.each(examples.rejected.answers)('받지 않을 답을 거절한다: $reason', ({ message }) => {
    expect(v.is(nativeAnswerSchema, message)).toBe(false);
  });
});
