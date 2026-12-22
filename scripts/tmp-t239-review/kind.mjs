import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { promisify } from 'node:util';
import { isDeepStrictEqual } from 'node:util';

const run = promisify(execFile);
const sh = async (file, ...args) => (await run(file, args, { maxBuffer: 1 << 28 })).stdout;
const quiet = (file, ...args) => sh(file, ...args).catch((error) => `ERR ${error.stderr || error.message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const started = Date.now();
const log = (...parts) => console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s]`, ...parts);

const PORT = 4566;
const NS = 'kube-system';
const REPO_VALUES = 'deploy/terraform/fluent-bit-collector-values.yaml';
const INPUT = '.config.pipeline.inputs[0]';
const OUTPUT = '.config.pipeline.outputs[0]';
const MUTATIONS = {
  memory512: ['.resources.limits.memory = "512Mi"'],
  chunks8: ['.config.service."storage.max_chunks_up" = 8'],
  debug: ['.config.service.log_level = "debug"'],
  none: [],
  head: [`${INPUT}.read_from_head = false`],
  json: ['.config.pipeline.filters[0].parser = "json"'],
  reserve: ['.config.pipeline.filters[0].reserve_data = true'],
  refresh: [`del(${INPUT}.refresh_interval)`],
  defaultcap: ['del(.config.service."scheduler.cap")'],
  retry: [`del(${OUTPUT}.retry_limit)`],
  memory: [`${INPUT}."storage.type" = "memory"`],
  nostorage: ['.storage.enabled = false'],
  smallbuffer: [`${OUTPUT}."storage.total_limit_size" = "5M"`],
};

const store = { streams: new Map(), groups: new Set(), numbers: new Map(), puts: 0, missingStream: undefined, fail: undefined, failed: 0 };
let server;
let sockets = new Set();
const startServer = () =>
  new Promise((resolve) => {
    server = https.createServer({ key: readFileSync('/tmp/tls.key'), cert: readFileSync('/tmp/tls.crt') }, (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const headers = { 'x-amzn-RequestId': randomUUID(), 'content-type': 'application/x-amz-json-1.1' };
        const target = String(req.headers['x-amz-target'] ?? '');
        const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (store.fail) {
          store.failed += 1;
          res.writeHead(400, headers);
          return res.end(JSON.stringify({ __type: store.fail, message: `simulated ${store.fail}` }));
        }
        if (target.endsWith('PutLogEvents')) {
          if (store.missingStream === body.logStreamName) {
            store.missingStream = undefined;
            res.writeHead(400, headers);
            return res.end(JSON.stringify({ __type: 'ResourceNotFoundException', message: 'The specified log stream does not exist.' }));
          }
          store.puts += 1;
          store.groups.add(body.logGroupName);
          const events = store.streams.get(body.logStreamName) ?? [];
          store.streams.set(body.logStreamName, events);
          const numbers = store.numbers.get(body.logStreamName) ?? new Set();
          store.numbers.set(body.logStreamName, numbers);
          for (const event of body.logEvents) {
            const numbered = /^\{"n":(\d+),/.exec(event.message);
            if (numbered) numbers.add(Number(numbered[1]));
            else events.push(event);
          }
        } else if (!target.endsWith('CreateLogStream')) log('unexpected call', target);
        res.writeHead(200, headers);
        res.end('{}');
      });
    });
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.listen(PORT, '0.0.0.0', resolve);
  });
const stopServer = () =>
  new Promise((resolve) => {
    server.close(resolve);
    for (const socket of sockets) socket.destroy();
    sockets = new Set();
  });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  log(ok ? 'PASS' : 'FAIL', name, detail);
};

const apply = async (documents) => {
  const file = `/tmp/${randomUUID()}.json`;
  writeFileSync(file, JSON.stringify({ apiVersion: 'v1', kind: 'List', items: documents }));
  await sh('kubectl', 'apply', '-f', file);
};
const pod = ({ namespace = 'tooday', name, container, script, env = {} }) => ({
  apiVersion: 'v1',
  kind: 'Pod',
  metadata: { namespace, name },
  spec: {
    restartPolicy: 'Never',
    terminationGracePeriodSeconds: 0,
    containers: [{ name: container, image: 'busybox:1.37', command: ['sh', '-c', script], env: Object.entries(env).map(([key, value]) => ({ name: key, value })) }],
  },
});
const waitPods = (namespace, ...names) => sh('kubectl', 'wait', '-n', namespace, '--for=condition=Ready', '--timeout=120s', ...names.map((name) => `pod/${name}`));
const writer = ({ name, count, perTick, tick, pad }) =>
  pod({
    name,
    container: 'w',
    script: `awk 'BEGIN{p=sprintf("%${pad}s","");gsub(/ /,"x",p);for(i=1;i<=${count};i++){printf "{\\"n\\":%d,\\"p\\":\\"%s\\"}\\n",i,p;if(i%${perTick}==0){fflush();system("sleep ${tick}")}}}'; sleep 3600`,
  });
const missing = (name, count) => {
  const got = store.numbers.get(`tooday.${name}.w`) ?? new Set();
  const lost = [];
  for (let i = 1; i <= count; i += 1) if (!got.has(i)) lost.push(i);
  return lost;
};

const helmValues = async (mutation) => {
  const gateway = (await sh('docker', 'network', 'inspect', 'kind', '-f', '{{range .IPAM.Config}}{{.Gateway}} {{end}}')).split(/\s+/).find((address) => /^\d+\./.test(address));
  const expression = [
    `${OUTPUT} += {"endpoint": "${gateway}", "port": ${PORT}, "tls.verify": false}`,
    '.env = [{"name": "AWS_ACCESS_KEY_ID", "value": "test"}, {"name": "AWS_SECRET_ACCESS_KEY", "value": "test"}]',
    ...MUTATIONS[mutation],
  ].join(' | ');
  writeFileSync('/tmp/values.yaml', await sh('yq', expression, REPO_VALUES));
  writeFileSync('/tmp/names.yaml', JSON.stringify({ serviceAccount: { name: 'fluent-bit-collector' }, config: { env: { LOG_REGION: 'ap-northeast-2', LOG_GROUP_NAME: '/tooday-production/containers' } } }));
};
const chart = ['fluent-bit-collector', 'oci://ghcr.io/fluent/helm-charts/fluent-bit-collector', '--version', '1.2.1', '-n', NS, '-f', '/tmp/values.yaml', '-f', '/tmp/names.yaml'];
const collectorPod = async () => JSON.parse(await sh('kubectl', 'get', 'pods', '-n', NS, '-l', 'app.kubernetes.io/name=fluent-bit-collector', '-o', 'json')).items.find((item) => !item.metadata.deletionTimestamp);
const waitCollector = async () => {
  for (let i = 0; i < 60; i += 1) {
    const current = await collectorPod();
    if (current?.status.conditions?.some((condition) => condition.type === 'Ready' && condition.status === 'True')) return current;
    await sleep(1000);
  }
  return undefined;
};
const install = async () => {
  await sh('helm', 'install', ...chart);
  const ready = await waitCollector();
  check('collector ready', Boolean(ready));
  if (!ready) throw new Error('collector is not ready');
};
const observe = async () => {
  const current = await collectorPod();
  const name = current.metadata.name;
  const proxy = `/api/v1/namespaces/${NS}/pods/${name}:2020/proxy`;
  const health = await quiet('kubectl', 'get', '--raw', `${proxy}/api/v2/health`);
  const metrics = await quiet('kubectl', 'get', '--raw', `${proxy}/api/v2/metrics/prometheus`);
  const metric = (key) => Number(new RegExp(`^${key}\\{[^}]*cloudwatch[^}]*\\} (\\S+)`, 'm').exec(metrics)?.[1] ?? Number.NaN);
  const node = current.spec.nodeName;
  const stats = JSON.parse(await sh('kubectl', 'get', '--raw', `/api/v1/nodes/${node}/proxy/stats/summary`));
  const memoryStats = stats.pods.find((item) => item.podRef.name === name)?.containers?.[0]?.memory;
  const memory = memoryStats?.workingSetBytes;
  const id = current.status.containerStatuses[0].containerID?.replace('containerd://', '');
  const cgroup = await quiet('docker', 'exec', 'kind-control-plane', 'sh', '-c', `d=$(find /sys/fs/cgroup -type d -name "*${id}*" | head -1); grep -E '^(anon|file|file_mapped|file_dirty) ' $d/memory.stat | tr '\\n' ' '; tr '\\n' ' ' < $d/memory.events; cat $d/memory.max; du -sm /var/fluent-bit/data | cut -f1`);
  const status = current.status.containerStatuses[0];
  return { ready: status.ready, restarts: status.restartCount, lastState: status.lastState, health: health.trim().slice(0, 160), retries: metric('fluentbit_output_retries_total'), retriesFailed: metric('fluentbit_output_retries_failed_total'), dropped: metric('fluentbit_output_dropped_records_total'), errors: metric('fluentbit_output_errors_total'), memoryMiB: Math.round((memory ?? 0) / 1048576), rssMiB: Math.round((memoryStats?.rssBytes ?? 0) / 1048576), cgroup: cgroup.replace(/(\d{7,})/g, (value) => `${Math.round(Number(value) / 1048576)}Mi`).trim() };
};
const healthy = (seen) => seen.ready && seen.health.includes('"ok"');
const untilComplete = async (writers, limitSeconds) => {
  const from = Date.now();
  while (Date.now() - from < limitSeconds * 1000) {
    if (writers.every(({ name, count }) => missing(name, count).length === 0)) return (Date.now() - from) / 1000;
    await sleep(1000);
  }
  return undefined;
};
const lossReport = (writers) => writers.map(({ name, count }) => { const lost = missing(name, count); return `${name}:${lost.length}/${count}${lost.length ? `(${lost[0]}..${lost.at(-1)})` : ''}`; }).join(' ');

async function basic() {
  const now = () => new Date().toISOString();
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const originals = [
    { level: 'warn', time: now(), message: 'auth_login_failed', instance: 'bff-0', category: 'security', emailHash: hash, ip: '198.51.100.5', requestId: randomUUID() },
    { level: 'warn', time: now(), message: 'auth_refresh_reuse_detected', instance: 'bff-0', category: 'security', userId: randomUUID(), ip: '198.51.100.6', requestId: randomUUID() },
    { level: 'info', time: now(), message: 'request', instance: 'bff-0', requestId: randomUUID(), method: 'GET', path: '/health', status: 200, durationMs: 0.9 },
    { level: 'info', time: now(), message: 'request', instance: 'bff-0', requestId: randomUUID(), method: 'POST', path: '/trpc/auth.login', status: 200, durationMs: 147.1 },
    { level: 'warn', time: now(), message: 'config_warning', detail: 'REDIS_URL이 rediss://가 아니다 — "따옴표" \\ 역슬래시 😀', nested: { list: [1, 'a', null, true], empty: {} }, big: 1234567890123, log: 'inner', stream: 'inner' },
    { level: 'error', time: now(), message: 'trpc_internal_error', path: 'task.create', field_message: 'x', stack: 'error: x\n    at <anonymous> (/app/a.js:1:2)\n    at y' },
  ];
  const plains = ['plain text line', '123', '"quoted"', '[1,2]', '{"a":1} trailing', '{"broken":', 'at async f (file:///app/.output/server/_libs/%5B2.mjs:1:2)'];
  await apply([pod({ name: 'early', container: 'web', script: 'echo early-first-line; sleep 3600' }), pod({ name: 'early-json', container: 'bff', script: 'echo "$L"; sleep 3600', env: { L: '{"early":1}' } })]);
  await waitPods('tooday', 'early', 'early-json');
  await sleep(3000);
  const kinds = (await sh('helm', 'template', ...chart)).match(/^kind: \S+/gm).map((line) => line.slice(6)).sort();
  check('h kinds', isDeepStrictEqual([...new Set(kinds)], ['ConfigMap', 'DaemonSet', 'ServiceAccount']), kinds.join());
  await install();
  const spec = (await collectorPod())?.spec;
  if (spec) {
    const mounts = spec.containers[0].volumeMounts;
    check('g writable mounts', isDeepStrictEqual(mounts.filter((mount) => !mount.readOnly).map((mount) => mount.mountPath).sort(), ['/fluent-bit/data', '/fluent-bit/etc/conf']), JSON.stringify(mounts.map((mount) => [mount.mountPath, Boolean(mount.readOnly)])));
    check('g no api token', !JSON.stringify(spec.volumes).includes('serviceAccountToken') && spec.serviceAccountName === 'fluent-bit-collector', JSON.stringify(spec.volumes));
  }
  const shortLived = Array.from({ length: 5 }, (_, index) => `short-${index}`);
  const shorts = Promise.all(
    shortLived.map(async (name, index) => {
      await sleep(index * 12_000);
      await apply([pod({ name, container: 'job', script: `echo ${name}-begin; sleep 3600` })]);
      await waitPods('tooday', name);
      await sleep(20_000);
      await sh('kubectl', 'delete', 'pod', '-n', 'tooday', name, '--grace-period=0', '--force').catch(() => {});
    }),
  );
  const counter = { name: 'counter', count: 5000, perTick: 50, tick: 0.5, pad: 50 };
  const lines = [...originals.map((value) => JSON.stringify(value)), ...plains];
  await apply([
    writer(counter),
    pod({ name: 'bff-1', container: 'bff', script: `printf '%s\\n' "$L"; echo stderr-line >&2; awk 'BEGIN{p=sprintf("%40000s","");gsub(/ /,"y",p);printf "{\\"level\\":\\"error\\",\\"long\\":\\"%s\\"}\\n",p}'; sleep 3600`, env: { L: lines.join('\n') } }),
    pod({ namespace: 'tooday-x', name: 'bff-1', container: 'bff', script: 'echo other-namespace; sleep 3600' }),
    pod({ namespace: 'other', name: 'x-tooday-y', container: 'tooday', script: 'echo other-namespace; sleep 3600' }),
  ]);
  await waitPods('tooday', 'bff-1', 'counter');
  await quiet('kubectl', 'exec', '-n', 'tooday', 'bff-1', '--', 'sh', '-c', 'echo exec-line; echo exec-line >&2');
  await sleep(12_000);
  await sh('kubectl', 'delete', 'pod', '-n', NS, (await collectorPod()).metadata.name, '--wait=false');
  await sleep(2000);
  log('collector restarted', Boolean(await waitCollector()));
  await shorts;
  const seconds = await untilComplete([counter], 60);
  await sleep(12_000);
  check('e restart loses nothing', seconds !== undefined, lossReport([counter]));
  const events = store.streams.get('tooday.bff-1.bff') ?? [];
  const messages = events.map((event) => event.message);
  log('streams', [...store.streams.keys(), ...store.numbers.keys()].filter((value, index, all) => all.indexOf(value) === index).sort().join(' '), 'groups', [...store.groups].join());
  for (const event of events) log('EVENT', event.timestamp, event.message.slice(0, 420));
  const stored = (await sh('kubectl', 'logs', '-n', 'tooday', 'bff-1', '--timestamps')).split('\n').filter(Boolean).map((line) => ({ at: Date.parse(line.slice(0, line.indexOf(' '))), text: line.slice(line.indexOf(' ') + 1) }));
  originals.forEach((original, index) => {
    const text = JSON.stringify(original);
    const found = events.filter((event) => { try { return isDeepStrictEqual(JSON.parse(event.message), original); } catch { return false; } });
    const at = stored.find((line) => line.text === text)?.at;
    check(`a same object ${index}`, found.length >= 1 && (found[0].message.match(/"time":/g) ?? []).length === 1);
    check(`a event time ${index}`, found.length >= 1 && found[0].timestamp === at, `${found[0]?.timestamp} ${at}`);
  });
  plains.forEach((plain) => check(`b plain ${plain.slice(0, 20)}`, messages.some((message) => { try { return JSON.parse(message).log === plain; } catch { return false; } })));
  check('b stderr', messages.some((message) => message.includes('stderr-line') && message.includes('"stream":"stderr"')));
  check('b long line joined', messages.some((message) => { try { return JSON.parse(message).long?.length === 40000; } catch { return false; } }));
  const everything = JSON.stringify([...store.streams.entries()]);
  check('c only tooday', !everything.includes('other-namespace') && ![...store.streams.keys(), ...store.numbers.keys()].some((name) => !/^tooday\.(early|early-json|bff-1|counter|short-\d)\.(web|bff|w|job)$/.test(name)));
  check('c exec output absent', !everything.includes('exec-line'));
  check('d first line of an earlier pod', everything.includes('early-first-line') && (store.streams.get('tooday.early-json.bff') ?? []).some((event) => event.message === '{"early":1}'));
  const arrived = shortLived.filter((name) => everything.includes(`${name}-begin`));
  check('i short-lived pods', arrived.length === shortLived.length, arrived.join());
  const fields = ['message', 'category', 'userId', 'ip', 'requestId'];
  const reuse = messages.map((message) => { try { return JSON.parse(message); } catch { return {}; } }).find((record) => record.message === 'auth_refresh_reuse_detected');
  check('4 query fields', Boolean(reuse) && fields.every((field) => typeof reuse[field] === 'string'));
}

async function outage({ writers, downSeconds, restart = false, limitSeconds = 420 }) {
  await install();
  await apply(writers.map(writer));
  await waitPods('tooday', ...writers.map(({ name }) => name));
  for (let i = 0; i < 40 && store.puts === 0; i += 1) await sleep(500);
  if (store.puts === 0) throw new Error('nothing arrived before the outage');
  await sleep(3000);
  log('before', lossReport(writers));
  await stopServer();
  log('server stopped');
  const until = Date.now() + downSeconds * 1000;
  const seen = [];
  let restarted = !restart;
  while (Date.now() < until) {
    await sleep(10_000);
    if (!restarted && Date.now() > until - (downSeconds * 1000) / 2) {
      restarted = true;
      await sh('kubectl', 'delete', 'pod', '-n', NS, (await collectorPod()).metadata.name, '--wait=false');
      await sleep(2000);
      log('collector restarted', Boolean(await waitCollector()));
    }
    const current = await observe();
    seen.push(current);
    log('down', JSON.stringify(current));
  }
  if (!restart) check('f ready and healthy while blocked', seen.length > 0 && seen.every(healthy));
  check('f retries grow', seen.at(-1).retries > 0, String(seen.at(-1).retries));
  await startServer();
  log('server started');
  const seconds = await untilComplete(writers, limitSeconds);
  log('RECOVERY SECONDS', seconds);
  check('f nothing lost', seconds !== undefined, lossReport(writers));
  const after = await observe();
  log('after', JSON.stringify(after));
  check('f no restart', after.restarts === 0, JSON.stringify(after.lastState));
  const pods = JSON.parse(await sh('kubectl', 'get', 'pods', '-n', 'tooday', '-o', 'json')).items;
  check('f app pods never restarted', pods.every((item) => item.status.containerStatuses[0].restartCount === 0 && item.status.phase === 'Running'));
  log('collector log', (await quiet('kubectl', 'logs', '-n', NS, (await collectorPod()).metadata.name, '--tail=2000')).split('\n').filter((line) => /warn|error/.test(line)).slice(0, 12).join('\n'));
}
const heavy = Array.from({ length: 10 }, (_, index) => ({ name: `w-${index}`, count: 24_000, perTick: 75, tick: 0.5, pad: 1000 }));
const light = Array.from({ length: 3 }, (_, index) => ({ name: `w-${index}`, count: 3000, perTick: 25, tick: 0.5, pad: 200 }));

async function overflow() {
  const writers = [{ name: 'w-0', count: 30_000, perTick: 300, tick: 0.5, pad: 1000 }];
  await install();
  await apply(writers.map(writer));
  await waitPods('tooday', 'w-0');
  for (let i = 0; i < 40 && store.puts === 0; i += 1) await sleep(500);
  if (store.puts === 0) throw new Error('nothing arrived before the outage');
  await stopServer();
  const seen = [];
  for (let i = 0; i < 9; i += 1) {
    await sleep(10_000);
    seen.push(await observe());
    log('down', JSON.stringify(seen.at(-1)));
  }
  const text = await sh('kubectl', 'logs', '-n', NS, (await collectorPod()).metadata.name);
  const evicted = text.split('\n').filter((line) => /evicted|to make room|drop/i.test(line));
  log('evicted lines', evicted.length, evicted.slice(0, 3).join('\n'));
  check('f2 eviction is logged', evicted.length > 0);
  check('f2 dropped records grow', seen.at(-1).dropped > 0, String(seen.at(-1).dropped));
  check('f2 still healthy and ready', seen.every(healthy));
  await startServer();
  await sleep(90_000);
  const lost = missing('w-0', 30_000);
  check('f2 newest arrive, older are lost', lost.length > 0 && !lost.includes(30_000), lossReport(writers));
  store.missingStream = 'tooday.w-1.w';
  await apply([writer({ name: 'w-1', count: 400, perTick: 10, tick: 0.5, pad: 50 })]);
  await waitPods('tooday', 'w-1');
  await sleep(40_000);
  const rejected = (await sh('kubectl', 'logs', '-n', NS, (await collectorPod()).metadata.name)).split('\n').filter((line) => /Rejecting the chunk/.test(line));
  log('rejected lines', rejected.join('\n'));
  check('missing stream drops one chunk and goes on', rejected.length === 1 && missing('w-1', 400).length > 0 && !missing('w-1', 400).includes(400), lossReport([{ name: 'w-1', count: 400 }]));
  log('after', JSON.stringify(await observe()));
}

async function debug() {
  log(await sh('cat', '/tmp/values.yaml'));
  await install();
  await apply([pod({ name: 'p', container: 'web', script: 'echo hello; sleep 3600' })]);
  await waitPods('tooday', 'p');
  const gateway = /endpoint: (\S+)/.exec(await sh('cat', '/tmp/values.yaml'))[1];
  log('wget', await quiet('kubectl', 'exec', '-n', 'tooday', 'p', '--', 'wget', '-T', '5', '-S', '-O', '-', `http://${gateway}:${PORT}/`));
  await sleep(20_000);
  log(await quiet('kubectl', 'logs', '-n', NS, (await collectorPod()).metadata.name, '--tail=200'));
  log('streams', [...store.streams.keys()].join());
}

async function full() {
  const writers = Array.from({ length: 20 }, (_, index) => ({ name: `w-${index}`, count: 34_000, perTick: 100, tick: 0.4, pad: 1000 }));
  await install();
  await apply(writers.map(writer));
  await waitPods('tooday', ...writers.map(({ name }) => name));
  for (let i = 0; i < 40 && store.puts === 0; i += 1) await sleep(500);
  if (store.puts === 0) throw new Error('nothing arrived before the outage');
  await stopServer();
  const seen = [];
  for (let i = 0; i < 20; i += 1) {
    await sleep(9000);
    seen.push(await observe());
    log('down', JSON.stringify(seen.at(-1)));
  }
  check('full buffer drops the oldest', seen.at(-1).dropped > 0, String(seen.at(-1).dropped));
  check('full no restart and ready', seen.every((item) => item.restarts === 0 && healthy(item)), JSON.stringify(seen.at(-1).lastState));
  await startServer();
  let previous = -1;
  for (let i = 0; i < 24; i += 1) {
    await sleep(5000);
    const total = [...store.numbers.values()].reduce((sum, numbers) => sum + numbers.size, 0);
    if (total === previous && i > 14) break;
    previous = total;
  }
  log('after', JSON.stringify(await observe()));
  check('full newest arrive', writers.every(({ name, count }) => !missing(name, count).includes(count)), lossReport(writers));
}

async function refused(type) {
  const writers = light;
  await install();
  await apply(writers.map(writer));
  await waitPods('tooday', ...writers.map(({ name }) => name));
  for (let i = 0; i < 40 && store.puts === 0; i += 1) await sleep(500);
  if (store.puts === 0) throw new Error('nothing arrived before the refusal');
  await sleep(3000);
  store.fail = type;
  await apply([pod({ name: 'late', container: 'web', script: 'echo late-line; sleep 3600' })]);
  const seen = [];
  for (let i = 0; i < 9; i += 1) {
    await sleep(10_000);
    seen.push(await observe());
    log('refused', JSON.stringify(seen.at(-1)));
  }
  store.fail = undefined;
  log('refused calls', store.failed);
  const seconds = await untilComplete(writers, 120);
  log('RECOVERY SECONDS', seconds);
  check('r ready and healthy while refused', seen.every(healthy));
  check('r nothing lost', seconds !== undefined, lossReport(writers));
  check('r late pod arrived', JSON.stringify([...store.streams.entries()]).includes('late-line'));
  const text = (await sh('kubectl', 'logs', '-n', NS, (await collectorPod()).metadata.name)).split('\n').filter((line) => /warn|error|Reject|not found/i.test(line));
  const shapes = new Map();
  for (const line of text) { const key = line.replace(/^\[[^\]]*\]/, '').replace(/\d+/g, 'N').slice(0, 200); shapes.set(key, (shapes.get(key) ?? 0) + 1); }
  for (const [key, count] of shapes) log('LINE', count, key);
}

const parts = {
  'refused-denied': [() => refused('AccessDeniedException'), 'none', []],
  'refused-throttled': [() => refused('ThrottlingException'), 'none', []],
  'refused-nogroup': [() => refused('ResourceNotFoundException'), 'none', []],
  full: [full, 'none', []],
  'full-512': [full, 'memory512', []],
  'full-chunks8': [full, 'chunks8', []],
  debug: [debug, 'debug', []],
  basic: [basic, 'none', []],
  'basic-head': [basic, 'head', ['d first line of an earlier pod']],
  'basic-json': [basic, 'json', ['a same object 0']],
  'basic-reserve': [basic, 'reserve', ['a same object 0']],
  'basic-refresh': [basic, 'refresh', ['i short-lived pods']],
  outage: [() => outage({ writers: heavy, downSeconds: 180 }), 'none', []],
  'outage-defaultcap': [() => outage({ writers: heavy, downSeconds: 180 }), 'defaultcap', []],
  overflow: [overflow, 'smallbuffer', []],
  short: [() => outage({ writers: light, downSeconds: 60, restart: true, limitSeconds: 150 }), 'none', []],
  'short-retry': [() => outage({ writers: light, downSeconds: 60, restart: true, limitSeconds: 100 }), 'retry', ['f nothing lost']],
  'short-memory': [() => outage({ writers: light, downSeconds: 60, restart: true, limitSeconds: 100 }), 'memory', ['f nothing lost']],
  'short-nostorage': [() => outage({ writers: light, downSeconds: 60, restart: true, limitSeconds: 100 }), 'nostorage', ['collector ready', 'f nothing lost']],
};
const [scenario, mutation, expected] = parts[process.argv[2]];
await helmValues(mutation);
await sh('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=fake-logs', '-keyout', '/tmp/tls.key', '-out', '/tmp/tls.crt');
await apply(['tooday', 'tooday-x', 'other'].map((name) => ({ apiVersion: 'v1', kind: 'Namespace', metadata: { name } })));
for (const name of ['tooday', 'tooday-x', 'other']) for (let i = 0; i < 60; i += 1) { if (!(await quiet('kubectl', 'get', 'serviceaccount', 'default', '-n', name)).startsWith('ERR')) break; await sleep(500); }
await startServer();
try {
  await scenario();
} catch (error) {
  check('scenario finished', false, `${error.message} ${error.stderr ?? ''}`);
}
log('collector log', (await quiet('kubectl', 'logs', '-n', NS, '-l', 'app.kubernetes.io/name=fluent-bit-collector', '--tail=25')));
const failed = results.filter(({ ok }) => !ok).map(({ name }) => name);
const good = expected.length === 0 ? failed.length === 0 : expected.some((name) => failed.includes(name));
console.log(`\n===== ${process.argv[2]} mutation=${mutation} checks=${results.length} failed=${JSON.stringify(failed)} expected=${JSON.stringify(expected)} => ${good ? 'AS EXPECTED' : 'UNEXPECTED'}`);
process.exit(good ? 0 : 1);
