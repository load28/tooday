export type RedisSend = (command: string, args: string[]) => Promise<unknown>;

export interface RedisScript {
  run(send: RedisSend, keys: readonly string[], args: readonly string[]): Promise<unknown>;
}

export function redisScript(source: string): RedisScript {
  const sha = new Bun.CryptoHasher('sha1').update(source).digest('hex');
  return {
    async run(send, keys, args) {
      const keysAndArgs = [String(keys.length), ...keys, ...args];
      try {
        return await send('EVALSHA', [sha, ...keysAndArgs]);
      } catch (error) {
        if (!isNoScriptError(error)) throw error;
        return send('EVAL', [source, ...keysAndArgs]);
      }
    },
  };
}

function isNoScriptError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('NOSCRIPT');
}
