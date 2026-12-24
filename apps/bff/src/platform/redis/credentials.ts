import { RedisClient } from 'bun';
import type { RedisConfig } from '#bff/platform/config/redis';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { withTimeout } from '#bff/platform/timeout';

const CHECK_TIMEOUT_MS = 5_000;
const REJECTION_PREFIXES = ['WRONGPASS ', 'NOAUTH '];

export async function assertRedisCredentials(
  { redisUrl }: Pick<RedisConfig, 'redisUrl'>,
  { logger, timeoutMs = CHECK_TIMEOUT_MS }: { logger: Pick<Logger, 'warn'>; timeoutMs?: number },
): Promise<void> {
  if (!redisUrl) return;
  const client = new RedisClient(redisUrl);
  try {
    await withTimeout(client.ping(), timeoutMs, () => new Error(`redis ping timeout (${timeoutMs}ms)`));
  } catch (error) {
    const message = errorMessage(error);
    if (REJECTION_PREFIXES.some((prefix) => message.startsWith(prefix))) {
      throw new Error(`Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: ${message}`);
    }
    logger.warn('redis_credentials_unverified', { message });
  } finally {
    client.close();
  }
}
