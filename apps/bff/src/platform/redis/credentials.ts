import { RedisClient } from 'bun';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { withTimeout } from '#bff/platform/timeout';

const CHECK_TIMEOUT_MS = 5_000;

const isRejection = (message: string): boolean => message.startsWith('WRONGPASS ') || message.startsWith('NOAUTH ');

export async function assertRedisCredentials(
  url: string | null,
  { logger, timeoutMs = CHECK_TIMEOUT_MS }: { logger: Pick<Logger, 'warn'>; timeoutMs?: number },
): Promise<void> {
  if (!url) return;
  const client = new RedisClient(url);
  try {
    await withTimeout(client.ping(), timeoutMs, () => new Error(`redis ping timeout (${timeoutMs}ms)`));
  } catch (error) {
    const message = errorMessage(error);
    if (isRejection(message)) throw new Error(`Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: ${message}`);
    logger.warn('redis_credentials_unverified', { message });
  } finally {
    client.close();
  }
}
