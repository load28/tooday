import { describe, expect, it } from 'bun:test';
import { REQUEST_ID_HEADER } from '@tooday/shared';
import { Hono } from 'hono';
import {
  buildLogRecord,
  createRequestLogger,
  errorFields,
  errorMessage,
  type Logger,
  renderPrettyLine,
  resolveRequestId,
} from '#bff/platform/logging';

describe('resolveRequestId', () => {
  it.each(['abcdefgh', 'req-123_ABC.xyz', 'a'.repeat(64), crypto.randomUUID()])('안전한 형식(%s)은 이어받는다', (id) => {
    expect(resolveRequestId(id)).toBe(id);
  });

  it.each([
    ['짧음(7자)', 'abcdefg'],
    ['김(65자)', 'a'.repeat(65)],
    ['개행 주입', 'abcdefgh\nlevel=error'],
    ['공백', 'abcd efgh'],
    ['JSON 깨기', 'abcdefgh"}'],
    ['빈 값', ''],
  ])('%s은 버리고 새로 만든다', (_label, id) => {
    const resolved = resolveRequestId(id);
    expect(resolved).not.toBe(id);
    expect(resolved).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('헤더가 없으면 새로 만든다', () => {
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('createRequestLogger', () => {
  it('잘못된 X-Request-Id는 로그·응답 모두 새 id로 대체한다', async () => {
    const logged: Record<string, unknown>[] = [];
    const log: Logger = { info: (_m, fields = {}) => logged.push(fields), warn: () => {}, error: () => {} };
    const app = new Hono().use('*', createRequestLogger(log)).get('/', (c) => c.text('ok'));
    const forged = 'x\r\nlevel=error forged';
    const res = await app.request('/', { headers: { [REQUEST_ID_HEADER]: encodeURIComponent(forged) } });
    const echoed = res.headers.get(REQUEST_ID_HEADER);
    expect(echoed).toMatch(/^[0-9a-f-]{36}$/);
    expect(logged[0]?.requestId).toBe(echoed);
  });
});

describe('buildLogRecord', () => {
  it('호출자 필드가 level·time·message를 덮어쓰지 못한다', () => {
    const record = buildLogRecord('info', 'login_failed', { level: 'error', message: 'forged', time: 'x', ok: 1 }, 'T');
    expect(record.level).toBe('info');
    expect(record.message).toBe('login_failed');
    expect(record.time).toBe('T');
    expect(record.field_level).toBe('error');
    expect(record.field_message).toBe('forged');
    expect(record.field_time).toBe('x');
    expect(record.ok).toBe(1);
  });
});

describe('buildLogRecord — 인스턴스 식별자 (T067)', () => {
  it('instance를 싣고, 호출자 필드가 덮어쓰지 못한다', () => {
    const record = buildLogRecord('info', 'e', { instance: 'forged' }, 'T', 'bff-7d9f-abc');
    expect(record.instance).toBe('bff-7d9f-abc');
    expect(record.field_instance).toBe('forged');
  });
});

describe('renderPrettyLine', () => {
  it('값·메시지의 CR/LF를 이스케이프해 한 줄을 지킨다', () => {
    const line = renderPrettyLine('info', 'login\nfake', { email: 'a@b.c\r\n[error] forged', n: 1 });
    expect(line).not.toMatch(/[\r\n]/);
    expect(line).toBe('[info] login\\nfake email=a@b.c\\r\\n[error] forged n=1');
  });
});

describe('errorMessage — 로그 message 필드 변환 (T191)', () => {
  it.each([
    ['Error', new Error('x'), 'x'],
    ['TypeError — 이름은 넣지 않는다', new TypeError('t'), 't'],
    ['빈 message의 Error', new Error(''), ''],
    ['문자열', 'boom', 'boom'],
    ['숫자', 42, '42'],
    ['undefined', undefined, 'undefined'],
    ['null', null, 'null'],
    ['message를 가진 Error 아닌 객체 — message를 읽지 않는다', { message: 'm' }, '[object Object]'],
    ['toString을 가진 객체', { toString: () => 'custom' }, 'custom'],
    ['symbol', Symbol('s'), 'Symbol(s)'],
    ['bigint', 10n, '10'],
    ['일반 객체', { a: 1 }, '[object Object]'],
  ])('%s', (_name, error, expected) => {
    expect(errorMessage(error)).toBe(expected);
  });
});

describe('errorMessage — 문자열로 바꿀 수 없는 값에도 던지지 않는다 (T193)', () => {
  const revocable = Proxy.revocable({}, {});
  revocable.revoke();

  class ThrowingMessageError extends Error {
    override get message(): string {
      throw new Error('getter');
    }
  }

  const errorWithMessage = (message: unknown) => Object.assign(new Error('x'), { message });

  it.each([
    ['프로토타입 없는 객체', Object.create(null), '[unprintable object]'],
    [
      '내용이 든 프로토타입 없는 객체 — 내용을 싣지 않는다',
      Object.assign(Object.create(null), { secret: 's3cr3t' }),
      '[unprintable object]',
    ],
    [
      'toString이 던지는 객체',
      {
        toString() {
          throw new Error('t');
        },
      },
      '[unprintable object]',
    ],
    ['toString·valueOf가 모두 객체를 돌려주는 객체', { toString: () => ({}), valueOf: () => ({}) }, '[unprintable object]'],
    ['폐기된 Proxy', revocable.proxy, '[unprintable object]'],
    [
      'getPrototypeOf 트랩이 던지는 Proxy',
      new Proxy(
        {},
        {
          getPrototypeOf() {
            throw new Error('gp');
          },
        },
      ),
      '[unprintable object]',
    ],
    ['message getter가 던지는 Error', new ThrowingMessageError(), '[unprintable object]'],
    [
      'toString이 던지는 함수',
      Object.assign(() => {}, {
        toString() {
          throw new Error('t');
        },
      }),
      '[unprintable function]',
    ],
    ['message가 객체인 Error', errorWithMessage({ a: 1 }), '[object Object]'],
    ['message가 프로토타입 없는 객체인 Error', errorWithMessage(Object.create(null)), '[unprintable object]'],
  ])('%s', (_name, error, expected) => {
    expect(errorMessage(error)).toBe(expected);
  });
});

describe('errorFields — code와 message만 싣는다 (T343)', () => {
  it.each([
    ['문자열 code', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), { code: 'ECONNREFUSED', message: 'refused' }],
    ['code 없음', new Error('x'), { message: 'x' }],
    ['숫자 code(DOMException)', new DOMException('slow', 'TimeoutError'), { message: 'slow' }],
    ['Error가 아닌 값의 code — 읽지 않는다', { code: 'X' }, { message: '[object Object]' }],
    ['다른 속성 — 싣지 않는다', Object.assign(new Error('x'), { client: { password: 'p' } }), { message: 'x' }],
    [
      'code getter가 던지는 Error',
      Object.defineProperty(new Error('x'), 'code', {
        get() {
          throw new Error('getter');
        },
      }),
      { message: 'x' },
    ],
  ])('%s', (_name, error, expected) => {
    expect(errorFields(error)).toStrictEqual(expected);
  });
});

describe('LogFields — 로그 필드 값은 JSON.stringify가 던지지 않는 타입만 받는다 (T195)', () => {
  const quiet: Logger = { info: () => {}, warn: () => {}, error: () => {} };
  const unknownValue: unknown = 'x';
  const unknownRecord: Record<string, unknown> = { a: 'x' };

  it('문자열·숫자·불리언·null·undefined·문자열 배열은 받고, 출력은 그대로다', () => {
    const fields = { s: 'x', n: 1, b: true, z: null, u: undefined, list: ['a', 'b'] };
    quiet.info('allowed', fields);
    expect(JSON.stringify(buildLogRecord('info', 'm', fields, 't'))).toBe(
      '{"level":"info","time":"t","message":"m","s":"x","n":1,"b":true,"z":null,"list":["a","b"]}',
    );
    expect(renderPrettyLine('info', 'm', fields)).toBe('[info] m s=x n=1 b=true z=null u=undefined list=["a","b"]');
  });

  it('그 밖의 값은 Logger·buildLogRecord·renderPrettyLine 모두 컴파일에서 거부한다', () => {
    // @ts-expect-error
    quiet.info('bigint', { n: 1n });
    // @ts-expect-error
    quiet.warn('bigint', { n: 1n });
    // @ts-expect-error
    quiet.error('bigint', { n: 1n });
    // @ts-expect-error
    quiet.info('bigint-array', { list: [1n] });
    // @ts-expect-error
    quiet.info('object-array', { list: [{}] });
    // @ts-expect-error
    quiet.info('object', { o: { a: {} } });
    // @ts-expect-error
    quiet.info('date', { d: new Date(0) });
    // @ts-expect-error
    quiet.info('function', { f: () => {} });
    // @ts-expect-error
    quiet.info('unknown', { v: unknownValue });
    // @ts-expect-error
    quiet.info('unknown-record', unknownRecord);
    // @ts-expect-error
    buildLogRecord('info', 'm', { v: unknownValue }, 't');
    // @ts-expect-error
    renderPrettyLine('info', 'm', { d: new Date(0) });
  });
});
