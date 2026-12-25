import { account, at, realTitles } from './lib.ts';
const big = await account(10000, (i) => realTitles[i]!, true);
await Bun.write('/tmp/web.json', JSON.stringify({ url: at('task.snapshot', { kind: 'project', projectId: big.ps[0] }), auth: big.auth }));
process.exit(0);
