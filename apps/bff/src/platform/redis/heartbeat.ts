import type { RedisClient } from 'bun';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { withTimeout } from '#bff/platform/timeout';

/** 연결 점검 주기와 응답 상한 — 명령 연결과 동기화 구독 연결이 같이 쓴다(T189) */
export const HEARTBEAT_INTERVAL_MS = 5_000;
export const HEARTBEAT_TIMEOUT_MS = 5_000;

export type HeartbeatClient = Pick<RedisClient, 'ping' | 'connect' | 'close' | 'connected' | 'onconnect'>;

/** 점검 한 단계(connect 또는 PING)의 결과 — 기다리는 사이 멈췄으면 stopped */
type StepOutcome = 'answered' | 'failed' | 'stopped';

export interface HeartbeatOptions {
  /** 로그에 남길 연결 이름 — 어느 연결이 멈췄는지 가린다 */
  name: string;
  logger: Pick<Logger, 'warn' | 'info'>;
  intervalMs?: number;
  timeoutMs?: number;
  /**
   * 연결이 붙을 때마다 부른다 — 누가 붙였든(점검, 다시 붙기, Bun 자동 재연결, 다른 쪽 connect).
   * heartbeat가 `client.onconnect`를 맡으므로 붙을 때 할 일은 여기로 넘긴다(T192)
   */
  onConnect?: () => void;
}

/**
 * T184: Redis 연결이(명령 연결, 동기화 구독 연결 — T189) 열려 보이지만 응답하지 않으면(반쯤 열린 연결) 알아차리고 새로 붙는다.
 * - 점검 주기마다 PING을 보낸다. 상한 안에 답하지 않거나 오류로 답하면(예: BUSY) 그 연결을 닫고 같은 흐름에서 바로 다시 붙는다
 *   (닫은 뒤 connect 전에 보낸 명령은 즉시 실패하고, connect를 부른 뒤의 명령은 새 연결을 기다린다).
 *   닫는 것은 그 PING을 보낸 연결이 아직 열린 지금 연결일 때뿐이다 — 기다리는 사이 이미 끊겼거나 다른 연결로 바뀌었으면
 *   멈춤만 기록하고, 다시 붙는 일은 진행 중인 재연결이나 다음 점검에 맡긴다(T192).
 *   연결이 바뀐 것은 `onconnect`로 센다(Bun은 자동 재연결 중 끊김에 onclose를 부르지 않는다 — 57회차 실측).
 * - 연결이 끊겨 있으면 먼저 다시 붙이고 같은 점검에서 PING까지 확인한다(Bun이 자동 재연결 중이면 그것을 기다린다).
 * - 로그는 상태가 바뀔 때만 남긴다 — 멈춤을 알아차릴 때 warn 1줄, 다시 PING에 답할 때 info 1줄
 *   (다시 붙기만 해서는 남기지 않는다 — 연결은 되지만 명령을 받지 못하는 Lua BUSY 같은 동안, T190).
 * PING은 명령 응답 상한(1초)이 아니라 이 상한으로 기다린다 — 바쁜 서버의 느린 응답을 끊김으로 보지 않게.
 */
export function startHeartbeat(
  client: HeartbeatClient,
  { name, logger, intervalMs = HEARTBEAT_INTERVAL_MS, timeoutMs = HEARTBEAT_TIMEOUT_MS, onConnect }: HeartbeatOptions,
): { stop(): void } {
  let stopped = false;
  let healthy = true;
  let probing = false;
  /** 연결 세대 — 붙을 때마다 하나씩 늘어 PING을 보낸 연결과 지금 연결을 가린다 */
  let connection = 0;

  client.onconnect = () => {
    connection += 1;
    onConnect?.();
  };

  const timeoutError = (command: string) => () => new Error(`redis ${command} timeout (${timeoutMs}ms)`);

  /** 한 단계를 상한 안에서 기다린다 — 실패면 멈춤을 기록한다. 기다리는 사이 멈췄으면 결과를 쓰지 않는다 */
  async function step(command: 'connect' | 'ping', send: () => Promise<unknown>): Promise<StepOutcome> {
    try {
      await withTimeout(send(), timeoutMs, timeoutError(command));
    } catch (error) {
      if (stopped) return 'stopped';
      markUnresponsive(error);
      return 'failed';
    }
    return stopped ? 'stopped' : 'answered';
  }

  /** 회복은 PING 답으로만 본다(T190) — 끊긴 연결은 먼저 다시 붙이고 같은 점검에서 PING까지 확인한다 */
  async function doProbe(): Promise<void> {
    // 끊겨 있던 연결은 connect가 실패해도 닫지 않는다 — 진행 중인 재연결을 끊지 않게(Bun이 자동 재연결 중이면 그것을 기다린다)
    if (!client.connected && (await step('connect', () => client.connect())) !== 'answered') return;
    // connect가 세대를 올리므로 PING을 보내기 직전에 읽는다
    const sentOn = connection;
    const ping = await step('ping', () => client.ping());
    if (ping === 'answered') markRecovered();
    else if (ping === 'failed' && isStillOpen(sentOn)) await reopen();
  }

  /**
   * PING을 보낸 연결이 아직 열린 지금 연결인가 — 끊긴 채면 진행 중인 재연결을 끊지 않게, 다른 연결로 바뀌었으면
   * 새 연결을 닫지 않게 둘 다 본다(T192)
   */
  function isStillOpen(sentOn: number): boolean {
    return client.connected && connection === sentOn;
  }

  function markUnresponsive(error: unknown): void {
    if (!healthy) return;
    healthy = false;
    logger.warn('redis_connection_unresponsive', {
      connection: name,
      message: errorMessage(error),
    });
  }

  function markRecovered(): void {
    if (healthy) return;
    healthy = true;
    logger.info('redis_connection_recovered', { connection: name });
  }

  /** 응답하지 않는 연결을 버리고 새로 붙는다 — 실패하면 다음 점검이 끊긴 연결로 보고 이어받는다 */
  async function reopen(): Promise<void> {
    client.close();
    try {
      await withTimeout(client.connect(), timeoutMs, timeoutError('connect'));
    } catch {
      // 다음 점검의 connect가 이어받는다
    }
  }

  /** 응답을 기다리는 점검이 있으면 새로 시작하지 않는다 */
  async function probe(): Promise<void> {
    if (probing) return;
    probing = true;
    try {
      await doProbe();
    } finally {
      probing = false;
    }
  }

  const timer = setInterval(() => void probe(), intervalMs);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      client.onconnect = null;
    },
  };
}
