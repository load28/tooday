/** 설정 오류 — 어떤 env가 문제인지만 알리고 값은 절대 메시지에 넣지 않는다. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}
