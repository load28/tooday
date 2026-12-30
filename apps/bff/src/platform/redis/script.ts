export type RedisSend = (command: string, args: string[]) => Promise<unknown>;

interface RedisScriptSource<Key extends string, Arg extends string> {
  keys: readonly Key[];
  args: readonly Arg[];
  lua: string;
}

export interface RedisScript<Name extends string> {
  run(send: RedisSend, values: Record<Name, string | number>): Promise<unknown>;
}

function declareLocals(names: readonly string[], table: 'KEYS' | 'ARGV'): string {
  return names.length === 0 ? '' : `local ${names.join(', ')} = unpack(${table})\n`;
}

export function redisScript<const Key extends string, const Arg extends string>({
  keys,
  args,
  lua,
}: RedisScriptSource<Key, Arg>): RedisScript<Key | Arg> {
  const source = declareLocals(keys, 'KEYS') + declareLocals(args, 'ARGV') + lua;
  const sha = new Bun.CryptoHasher('sha1').update(source).digest('hex');
  return {
    async run(send, values) {
      const keysAndArgs = [String(keys.length), ...[...keys, ...args].map((name) => String(values[name]))];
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
