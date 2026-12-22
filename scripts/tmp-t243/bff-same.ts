const [base, head] = process.argv.slice(2);
const before = await import(`${base}/apps/bff/src/platform/logging.ts`);
const after = await import(`${head}/apps/bff/src/platform/logging.ts`);
const revocable = Proxy.revocable({}, {});
revocable.revoke();
const errors = [new Error('x\ny'), new TypeError(''), 'boom', 42, undefined, null, 10n, Symbol('s'), { a: 1 }, Object.create(null), revocable.proxy];
const fieldSets = [
  {},
  { level: 'x', time: 'y', message: 'z', instance: 'w', userId: 'u', n: 1.5, b: false, z: null, u: undefined, list: ['a', 'b\n'] },
  { message: '한글 "따옴표"\r\n줄', ip: '203.0.113.9' },
];
const printed: string[] = [];
console.log = (line: string) => printed.push(`out ${line}`);
console.error = (line: string) => printed.push(`err ${line}`);
Date.prototype.toISOString = () => 'TIME';
const run = (logging: typeof before): string[] => {
  printed.length = 0;
  for (const format of ['json', 'pretty'] as const) {
    const logger = logging.createLogger(format);
    for (const level of ['info', 'warn', 'error'] as const) {
      logger[level]('event');
      for (const fields of fieldSets) logger[level]('event\nx', fields);
      for (const error of errors) logger[level]('event', { message: logging.errorMessage(error) });
    }
  }
  return [...printed];
};
const [a, b] = [run(before), run(after)];
const same = a.length === b.length && a.every((line, index) => line === b[index]);
process.stdout.write(`BFF LINES ${a.length} same=${same}\n${a.slice(0, 4).join('\n')}\n`);
process.exit(same && before !== after ? 0 : 1);
