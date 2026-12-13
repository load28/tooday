import { describe, expect, it } from 'bun:test';
import { redisScript } from '#bff/platform/redis/script';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

function recordingSend(reply: (command: string) => unknown) {
  const calls: Array<[string, string[]]> = [];
  const send = async (command: string, args: string[]) => {
    calls.push([command, args]);
    return reply(command);
  };
  return { calls, send };
}

const noScript = () => {
  throw new Error('NOSCRIPT No matching script. Please use EVAL.');
};

describe('redisScript', () => {
  it('본문 대신 SHA1 다이제스트와 키 수·키·인자를 EVALSHA로 보낸다', async () => {
    const script = redisScript("return 'Immabe a cached script'");
    const { calls, send } = recordingSend(() => 'ok');
    expect(await script.run(send, ['k1', 'k2'], ['a'])).toBe('ok');
    expect(calls).toEqual([['EVALSHA', ['c664a3bf70bd1d45c4284ffebb65a6f2299bfc9f', '2', 'k1', 'k2', 'a']]]);
  });

  it('NOSCRIPT면 같은 키·인자로 본문을 EVAL로 보내고 그 결과를 돌려준다', async () => {
    const { calls, send } = recordingSend((command) => (command === 'EVALSHA' ? noScript() : 'from eval'));
    expect(await redisScript('return 1').run(send, ['k'], ['a'])).toBe('from eval');
    expect(calls.map(([command]) => command)).toEqual(['EVALSHA', 'EVAL']);
    expect(calls[1]).toEqual(['EVAL', ['return 1', '1', 'k', 'a']]);
  });

  it('NOSCRIPT 뒤 EVAL마저 실패하면 그 오류를 그대로 던지고 다시 보내지 않는다', async () => {
    const { calls, send } = recordingSend((command) => {
      if (command === 'EVALSHA') return noScript();
      throw new Error('ERR Error running script');
    });
    await expect(redisScript('return 1').run(send, ['k'], ['a'])).rejects.toThrow('ERR Error running script');
    expect(calls.map(([command]) => command)).toEqual(['EVALSHA', 'EVAL']);
  });

  it('NOSCRIPT가 아닌 오류는 EVAL 없이 그대로 던진다', async () => {
    const { calls, send } = recordingSend(() => {
      throw new Error('ERR wrong number of arguments');
    });
    await expect(redisScript('return 1').run(send, [], [])).rejects.toThrow('ERR wrong number of arguments');
    expect(calls.map(([command]) => command)).toEqual(['EVALSHA']);
  });
});

describe.skipIf(!redisTestUrl)('redisScript (통합 — Redis 필요)', () => {
  it('스크립트 캐시가 비어 있으면 EVAL로 한 번 올리고, 그다음부터는 EVALSHA만 보낸다', async () => {
    const redis = await testRedis();
    await redis.send('SCRIPT', ['FLUSH']);
    const script = redisScript("return redis.call('INCR', KEYS[1])");
    const commands: string[] = [];
    const send = (command: string, args: string[]) => {
      commands.push(command);
      return redis.send(command, args);
    };
    expect(await script.run(send, ['t:script'], [])).toBe(1);
    expect(await script.run(send, ['t:script'], [])).toBe(2);
    expect(commands).toEqual(['EVALSHA', 'EVAL', 'EVALSHA']);
  });
});
