import { RedisClient } from 'bun';

/**
 * Redis 통합 테스트 전제 관리 — platform/db/testing.ts의 testDatabase()와 같은 역할.
 *
 * Redis는 REDIS_TEST_URL(우선) 또는
 * REDIS_URL이 있을 때만 돈다. 없으면 redisTestUrl이 null이고, 테스트는 이 값으로
 * 스킵을 선언한다 — `describe.skipIf(!redisTestUrl)`.
 *
 * 실 데이터와 섞이지 않도록 전용 논리 DB(index)로 강제하고, 호출 시 FLUSHDB로 비워
 * 테스트 간 격리를 보장한다(testDatabase의 truncate와 같은 위치).
 */
const TEST_DB_INDEX = 15;

export const redisTestUrl: string | null = resolveTestUrl();

function resolveTestUrl(): string | null {
  const raw = process.env.REDIS_TEST_URL ?? process.env.REDIS_URL;
  if (!raw) return null;
  // db 0(실 데이터)을 절대 FLUSH하지 않도록 URL 경로를 전용 인덱스로 덮는다.
  // (재접속 시에도 URL 기준으로 같은 db가 선택된다.)
  const url = new URL(raw);
  url.pathname = `/${TEST_DB_INDEX}`;
  return url.toString();
}

let shared: RedisClient | null = null;

/**
 * 격리된 Redis 클라이언트를 돌려준다. 클라이언트는 프로세스당 하나를 공유하고,
 * 호출마다 전용 DB를 SELECT + FLUSHDB해 이전 테스트의 잔여 키를 지운다.
 *
 * redisTestUrl이 null이면(스킵 가드를 우회해 호출된 경우) 즉시 던진다.
 */
export async function testRedis(): Promise<RedisClient> {
  if (!redisTestUrl) {
    throw new Error('testRedis()는 REDIS_TEST_URL/REDIS_URL이 설정됐을 때만 호출할 수 있다. redisTestUrl로 스킵을 가드하라.');
  }
  shared ??= new RedisClient(redisTestUrl);
  // URL에 db가 박혀 있어도, 재접속 등으로 db 0에 붙는 사고를 막는 이중 안전장치.
  await shared.send('SELECT', [String(TEST_DB_INDEX)]);
  await shared.send('FLUSHDB', []);
  return shared;
}

/**
 * 테스트할 연결만 거치게 하는 TCP 프록시 — freezeExisting() 뒤 그때 열려 있던 연결은 소켓을 연 채 오가는 바이트를
 * 버리고(서버 노드 교체·네트워크 유실로 반쯤 열린 연결), 새 연결은 그대로 통과시킨다(T183).
 * 서버 쪽 연결이 닫히면 클라이언트 쪽도 닫고, 클라이언트 쪽이 닫히면 서버 쪽도 닫는다.
 * 구독 연결(T183)과 명령 연결(T184) 테스트가 함께 쓴다.
 */
export function startFreezableProxy(targetUrl: string) {
  interface Connection {
    upstream: Awaited<ReturnType<typeof Bun.connect>> | null;
    pending: Uint8Array[];
    frozen: boolean;
    droppedBytes: number;
    /** 붙잡아 둔 클라이언트 → 서버 바이트(null이면 붙잡지 않음) */
    held: Uint8Array[] | null;
    lastFromClient: string;
  }
  const target = new URL(targetUrl);
  const connections = new Set<Connection>();
  const lastBytesOfClosed: string[] = [];
  const server = Bun.listen<Connection>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      async open(client) {
        const connection: Connection = {
          upstream: null,
          pending: [],
          frozen: false,
          droppedBytes: 0,
          held: null,
          lastFromClient: '',
        };
        client.data = connection;
        connections.add(connection);
        connection.upstream = await Bun.connect({
          hostname: target.hostname,
          port: Number(target.port || 6379),
          socket: {
            data(_socket, data) {
              if (!connection.frozen) client.write(data);
            },
            close() {
              client.end();
            },
            error() {},
          },
        });
        for (const chunk of connection.pending.splice(0)) connection.upstream.write(chunk);
      },
      data(client, data) {
        const connection = client.data;
        connection.lastFromClient = Buffer.from(data).toString('hex');
        if (connection.frozen) connection.droppedBytes += data.byteLength;
        else if (connection.held) connection.held.push(new Uint8Array(data));
        else if (connection.upstream) connection.upstream.write(data);
        else connection.pending.push(new Uint8Array(data));
      },
      close(client) {
        connections.delete(client.data);
        lastBytesOfClosed.push(client.data.lastFromClient);
        client.data.upstream?.end();
      },
      error() {},
    },
  });
  const url = new URL(targetUrl);
  url.hostname = '127.0.0.1';
  url.port = String(server.port);
  return {
    url: url.toString(),
    /** 지금 열린 연결을 얼리고, 얼린 연결에서 버린 바이트 수를 돌려주는 함수를 준다 */
    freezeExisting(): () => number {
      const frozen = [...connections];
      for (const connection of frozen) connection.frozen = true;
      return () => frozen.reduce((sum, connection) => sum + connection.droppedBytes, 0);
    },
    /**
     * 지금 열린 연결로 가는 요청을 붙잡아 두고, 돌려준 함수를 부르면 그때 서버로 보내고 보낸 바이트 수를 돌려준다 — 응답이 늦는
     * 서버(바쁜 서버)처럼 그 사이 보낸 명령의 응답이 풀 때까지 늦는다. 버리지 않으므로 연결은 그대로 산다.
     */
    holdExisting(): () => number {
      const held = [...connections];
      for (const connection of held) connection.held ??= [];
      return () => {
        let released = 0;
        for (const connection of held) {
          const chunks = connection.held ?? [];
          connection.held = null;
          for (const chunk of chunks) {
            connection.upstream?.write(chunk);
            released += chunk.byteLength;
          }
        }
        return released;
      };
    },
    /** 지금 열려 있는 연결 수 */
    openConnections(): number {
      return connections.size;
    },
    lastBytesOfClosed(): readonly string[] {
      return lastBytesOfClosed;
    },
    stop(): void {
      server.stop(true);
      for (const connection of connections) connection.upstream?.end();
    },
  };
}

export async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await Bun.sleep(10);
  }
  return predicate();
}

export async function numsubOf(admin: RedisClient, channel: string): Promise<number> {
  const [, count] = (await admin.send('PUBSUB', ['NUMSUB', channel])) as [string, number];
  return Number(count);
}
