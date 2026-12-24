const sleep = Bun.sleep;
Bun.sleep = ((ms: number) => {
  if (process.exitCode === undefined && (globalThis as { stopping?: boolean }).stopping) console.error(`@@P ${JSON.stringify(['sleep', ms])}`);
  return sleep(Math.min(Number(ms), (globalThis as { stopping?: boolean }).stopping ? 50 : Number(ms)));
}) as typeof Bun.sleep;
process.on('SIGTERM', () => {
  (globalThis as { stopping?: boolean }).stopping = true;
});
