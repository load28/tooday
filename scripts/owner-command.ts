import { join } from 'node:path';
import { type Fields, fields, readResources } from './ci/rendered-manifest.ts';

const template = join(import.meta.dir, '../deploy/k8s/operations/owner-command-job.yaml');
const inNamespace = ['--namespace', 'tooday'] as const;

const kubectl = (args: readonly string[], stdin?: string): string => {
  const { exitCode, stdout } = Bun.spawnSync(['kubectl', ...inNamespace, ...args], {
    stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin),
    stderr: 'inherit',
  });
  if (exitCode !== 0) throw new Error(`kubectl ${args[0]}이 실패했다(종료 코드 ${exitCode})`);
  return stdout.toString().trim();
};

const jobFor = (image: string, args: readonly string[]): Fields => {
  const [job = {}] = readResources(template);
  const pod = fields(fields(fields(job.spec)?.template)?.spec);
  const [container] = pod?.containers as readonly Fields[];
  Object.assign(container as Fields, { image, args });
  return job;
};

const image = kubectl(['get', 'deployment', 'bff', '--output', 'jsonpath={.spec.template.spec.containers[?(@.name=="bff")].image}']);
const name = kubectl(['create', '--output', 'name', '--filename', '-'], JSON.stringify(jobFor(image, process.argv.slice(2))));
console.error(name);
const logs = Bun.spawnSync(['kubectl', ...inNamespace, 'logs', '--follow', '--pod-running-timeout=2m', name], {
  stdout: 'inherit',
  stderr: 'inherit',
});
const done = Bun.spawnSync(['kubectl', ...inNamespace, 'wait', '--for=condition=complete', '--timeout=15s', name], {
  stdout: 'inherit',
  stderr: 'inherit',
});
process.exit(logs.exitCode === 0 && done.exitCode === 0 ? 0 : 1);
