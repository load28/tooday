import { acceptRequestId, buildLogRecord, errorMessage, type LogFields, type LogLevel, REQUEST_ID_HEADER } from '@tooday/shared';
import { createMiddleware } from 'hono/factory';

export type { LogFields } from '@tooday/shared';
export { buildLogRecord, errorMessage } from '@tooday/shared';

export function errorStack(error: unknown): string | undefined {
  try {
    return error instanceof Error ? error.stack : undefined;
  } catch {
    return undefined;
  }
}

function errorCode(error: unknown): string | undefined {
  try {
    return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 로그에 싣는 오류 필드 — code(서버 오류면 SQLSTATE, 소켓 오류면 Node 오류 코드)와 message만.
 * 오류 객체를 통째로 싣지 않는다: 풀은 오류에 클라이언트를 붙이고(`err.client`), 그 안에 연결 설정(비밀번호)이 있다.
 */
export function errorFields(error: unknown): { code?: string; message: string } {
  const code = errorCode(error);
  const message = errorMessage(error);
  return code === undefined ? { message } : { code, message };
}

export type LogFormat = 'json' | 'pretty';

export interface Logger {
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

/**
 * T067: 이 프로세스의 식별자 — 쿠버네티스는 HOSTNAME에 Pod 이름을 넣는다. 여러 Pod의 로그를 모았을 때
 * 어느 Pod의 기록인지 가린다. HOSTNAME이 없으면(로컬 등) 프로세스마다 임의 값.
 */
export const LOG_INSTANCE: string = process.env.HOSTNAME?.trim() || `local-${crypto.randomUUID().slice(0, 8)}`;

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
