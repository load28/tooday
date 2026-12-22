export type LogLevel = 'info' | 'warn' | 'error';

export type LogFieldValue = string | number | boolean | null | undefined | readonly string[];
export type LogFields = Record<string, LogFieldValue>;

/**
 * 잡은 값을 로그 `message` 필드 문자열로 바꾼다(T191). catch 변수는 unknown이다(strict의 useUnknownInCatchVariables).
 * Error면 String(message), 아니면 String(값) — 이름(TypeError 등)·스택은 넣지 않는다.
 *
 * 어떤 값에도 던지지 않는다(T193). BFF에서 부르는 곳은 모두 catch 처리기 안이라, 여기서 던지면 원래 오류 로그가 사라지고
 * 처리되지 않은 거절이 되어 Bun이 프로세스를 끝낸다. 웹에서는 오류 화면 대신 JSON 500이 나간다(T243).
 * 문자열로 바꾸는 중에 던지는 값(프로토타입 없는 객체, 폐기된 Proxy, message getter가 던지는 Error 등)은
 * `[unprintable <typeof>]`로 남긴다. 무엇이 든 객체인지 모르므로 값의 내용은 싣지 않는다(OWASP Logging Cheat Sheet "Data to exclude").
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
