export interface Backoff {
  baseMs: number;
  capMs: number;
}

export function fullJitterDelayMs(failures: number, { baseMs, capMs }: Backoff): number {
  return Math.random() * Math.min(capMs, baseMs * 2 ** failures);
}
