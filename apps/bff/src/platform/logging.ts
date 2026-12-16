import { createMiddleware } from 'hono/factory';

export type LogFormat = 'json' | 'pretty';
export type LogLevel = 'info' | 'warn' | 'error';

export type LogFieldValue = string | number | boolean | null | undefined | readonly string[];
export type LogFields = Record<string, LogFieldValue>;

export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

/**
 * 잡은 값을 로그 `message` 필드 문자열로 바꾼다(T191). catch 변수는 unknown이다(strict의 useUnknownInCatchVariables).
 * Error면 String(message), 아니면 String(값) — 이름(TypeError 등)·스택은 넣지 않는다.
 *
 * 어떤 값에도 던지지 않는다(T193). 호출하는 곳이 모두 catch 처리기 안이라, 여기서 던지면 원래 오류 로그가 사라지고
 * 처리되지 않은 거절이 되어 Bun이 프로세스를 끝낸다. 문자열로 바꾸는 중에 던지는 값(프로토타입 없는 객체,
 * 폐기된 Proxy, message getter가 던지는 Error 등)은 `[unprintable <typeof>]`로 남긴다. 무엇이 든 객체인지 모르므로
 * 값의 내용은 싣지 않는다(OWASP Logging Cheat Sheet "Data to exclude").
 */
export function errorMessage(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return `[unprintable ${typeof error}]`;
  }
}

const RESERVED_LOG_KEYS = new Set(['level', 'time', 'message', 'instance']);

/**
 * T067: 이 프로세스의 식별자 — 쿠버네티스는 HOSTNAME에 Pod 이름을 넣는다. 여러 Pod의 로그를 모았을 때
 * 어느 Pod의 기록인지 가린다. HOSTNAME이 없으면(로컬 등) 프로세스마다 임의 값.
 */
export const LOG_INSTANCE: string = process.env.HOSTNAME?.trim() || `local-${crypto.randomUUID().slice(0, 8)}`;

/**
 * JSON 로그 레코드. 호출자 필드가 예약 키(level·time·message·instance)를 덮어써
 * 로그 레벨·이벤트명을 위조하지 못하게, 충돌 키는 `field_` 접두사로 보존한다.
 */
export function buildLogRecord(level: LogLevel, message: string, fields: LogFields, time: string, instance?: string): LogFields {
  const safe: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    safe[RESERVED_LOG_KEYS.has(key) ? `field_${key}` : key] = value;
  }
  return { level, time, message, ...(instance === undefined ? {} : { instance }), ...safe };
}

/** CR·LF를 이스케이프해 한 로그 = 한 줄을 지킨다(값에 섞인 개행으로 가짜 로그 줄을 만들지 못하게). */
function escapeLineBreaks(value: string): string {
  return value.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

/** pretty 포맷 한 줄 — 메시지·키·값 모두 개행을 이스케이프한다. */
export function renderPrettyLine(level: LogLevel, message: string, fields: LogFields): string {
  const rendered = Object.entries(fields)
    .map(
      ([key, value]) =>
        `${escapeLineBreaks(key)}=${escapeLineBreaks(typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value)))}`,
    )
    .join(' ');
  return `[${level}] ${escapeLineBreaks(message)}${rendered ? ` ${rendered}` : ''}`;
}

export function createLogger(format: LogFormat): Logger {
  const write = (level: LogLevel, message: string, fields: LogFields = {}) => {
    const emit = level === 'error' ? console.error : console.log;
    if (format === 'json') {
      emit(JSON.stringify(buildLogRecord(level, message, fields, new Date().toISOString(), LOG_INSTANCE)));
      return;
    }
    emit(renderPrettyLine(level, message, fields));
  };

  return {
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
  };
}

export const REQUEST_ID_HEADER = 'X-Request-Id';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

export function acceptRequestId(incoming: string | undefined): string | undefined {
  return incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : undefined;
}

/** 클라이언트가 보낸 request id는 안전한 형식일 때만 이어받는다 — 로그 위조·주입·과대 헤더 방지. */
export function resolveRequestId(incoming: string | undefined): string {
  return acceptRequestId(incoming) ?? crypto.randomUUID();
}

/** 요청마다 request id를 부여(전파)하고 완료 시 구조화 로그를 남긴다 */
export type RequestIdVariables = { requestId?: string };

export function createRequestLogger(log: Logger) {
  return createMiddleware<{ Variables: RequestIdVariables }>(async (c, next) => {
    const requestId = resolveRequestId(c.req.header(REQUEST_ID_HEADER));
    c.set('requestId', requestId); // 보안 이벤트 등 하위 로그가 같은 id로 묶이게
    const startedAt = performance.now();
    await next();
    c.res.headers.set(REQUEST_ID_HEADER, requestId);
    log.info('request', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    });
  });
}
