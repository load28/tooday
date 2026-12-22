import { cpSync, existsSync, mkdtempSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeAws } from '../scripts/fake-aws.ts';

let failing: string | undefined;
const start = () => {
  const aws = startFakeAws();
  const front = Bun.serve({
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const body = await request.text();
      const target = request.headers.get('x-amz-target') ?? '';
      const action = target.split('.')[1] ?? new URLSearchParams(body).get('Action') ?? '';
      if (failing !== undefined && `${action} ${body}`.startsWith(failing.split('|')[0] ?? '') && body.includes(failing.split('|')[1] ?? '')) {
        return target
          ? Response.json({ __type: 'InvalidRequestException', message: 'injected' }, { status: 400 })
          : new Response('<ErrorResponse><Error><Code>InvalidDBInstanceState</Code><Message>injected: instance is not in available state</Message></Error></ErrorResponse>', { status: 400, headers: { 'content-type': 'text/xml' } });
      }
      return fetch(aws.url, { method: 'POST', headers: request.headers, body });
    },
  });
  return { aws, url: `http://127.0.0.1:${front.port}` };
};
const run = async (dir: string, url: string, ...args: string[]) => {
  const p = Bun.spawn(['terraform', ...args], { cwd: dir, env: { ...process.env, AWS_ENDPOINT_URL: url, TF_CLI_ARGS: '-no-color' }, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out: out + err };
};
const scenario = async (name: string, steps: (s: any) => Promise<void>) => {
  const { aws, url } = start();
  const dir = mkdtempSync(join(tmpdir(), 'lab-'));
  const log = (t: string) => console.log(`[${name}] ${t}`);
  const use = async (shape: string) => {
    copyFileSync(`tmp-lab/${shape}/main.tf`, join(dir, 'main.tf'));
    const r = await run(dir, url, 'init', '-input=false');
    if (r.code !== 0) log(r.out);
  };
  const apply = async (label: string, args: string[] = [], fail?: string) => {
    failing = fail;
    const plan = await run(dir, url, 'plan', '-input=false', '-out=p', ...args);
    const r = await run(dir, url, 'apply', '-input=false', 'p');
    failing = undefined;
    const state = existsSync(join(dir, 'terraform.tfstate')) ? readFileSync(join(dir, 'terraform.tfstate'), 'utf8') : '';
    const real = aws.ownerPasswords.at(-1);
    const migrate = aws.writesTo('tooday/production/bff-migrate').at(-1);
    const all = [...aws.ownerPasswords, ...aws.writesTo('tooday/production/db-owner'), ...aws.writesTo('tooday/production/bff-migrate').map((v) => new URL(JSON.parse(v).DATABASE_URL).password)];
    const changes = plan.out.split('\n').filter((l) => /^ {2}# |^Plan:|No changes|^Error/.test(l)).map((l) => l.trim());
    log(`${label}: plan ${plan.code} [${changes.join(' / ')}] apply ${r.code} ${r.out.split('\n').filter((l) => /^(Error|│ Error)/.test(l)).join(' ')}`);
    log(`   DB가 받은 수 ${aws.ownerPasswords.length}, bff-migrate 쓴 수 ${aws.writesTo('tooday/production/bff-migrate').length}, bff-migrate로 DB에 붙는가: ${migrate === undefined ? '비밀 없음' : String(new URL(JSON.parse(migrate).DATABASE_URL).password === real)}, 상태의 번호 ${/"password_wo_version": (\w+)/.exec(state)?.[1]}, 상태에 남은 값 ${new Set(all.filter((v) => state.includes(v))).size}/${new Set(all).size}`);
  };
  await steps({ use, apply, log });
  aws.stop();
};
const MOD = 'ModifyDBInstance|';
const scenarios: Record<string, () => Promise<void>> = {
  old: () => scenario('지금 모양', async ({ use, apply }) => {
    await use('old');
    await apply('처음');
    await apply('다시');
    await apply('회전, RDS 수정 실패', ['-replace=random_password.db'], MOD);
    await apply('다시 apply');
    await apply('한 번 더 회전', ['-replace=random_password.db']);
  }),
  new: () => scenario('새 모양', async ({ use, apply }) => {
    await use('new');
    await apply('처음');
    await apply('다시');
    await apply('번호 2, RDS 수정 실패', ['-var=number=2'], MOD);
    await apply('다시 apply', ['-var=number=2']);
    await apply('번호 3', ['-var=number=3']);
  }),
  create: () => scenario('새 모양: 만들기 실패', async ({ use, apply }) => {
    await use('new');
    await apply('처음, RDS 만들기 실패', [], 'CreateDBInstance|');
    await apply('다시 apply');
    await apply('번호 2, bff-migrate 쓰기 실패', ['-var=number=2'], 'PutSecretValue|bff-migrate');
    await apply('다시 apply', ['-var=number=2']);
    await apply('번호 3, db-owner 쓰기 실패', ['-var=number=3'], 'PutSecretValue|db-owner');
    await apply('다시 apply', ['-var=number=3']);
  }),
  migrate: () => scenario('옮기기', async ({ use, apply }) => {
    await use('old');
    await apply('지금 모양');
    await use('new');
    await apply('새 모양으로');
    await apply('다시');
    await use('old');
    await apply('되돌리기');
    await apply('다시');
  }),
  migrateFail: () => scenario('옮기다 실패', async ({ use, apply }) => {
    await use('old');
    await apply('지금 모양');
    await use('new');
    await apply('새 모양으로, RDS 수정 실패', [], MOD);
    await apply('다시 apply');
    await apply('번호 2', ['-var=number=2']);
  }),
};
await scenarios[process.argv[2] ?? '']?.();
