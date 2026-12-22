import { join } from 'node:path';
import { type Fields, readResources } from './ci/rendered-manifest.ts';

type OwnerCommandJob = Fields & { readonly spec: { readonly template: { readonly spec: { readonly containers: [Fields] } } } };

const kubectl = ['kubectl', '--namespace', 'tooday'] as const;

const read = (args: readonly string[], stdin = ''): string => {
  const { success, stdout } = Bun.spawnSync([...kubectl, ...args], { stdin: Buffer.from(stdin), stderr: 'inherit' });
  if (!success) process.exit(1);
  return stdout.toString().trim();
};

const show = (args: readonly string[]): boolean =>
  Bun.spawnSync([...kubectl, ...args], { stdout: 'inherit', stderr: 'inherit' }).success;

const deployedImage = 'jsonpath={.spec.template.spec.containers[?(@.name=="bff")].image}';
const image = read(['get', 'deployment', 'bff', '--output', deployedImage]);
const [job] = readResources(join(import.meta.dir, '../deploy/k8s/operations/owner-command-job.yaml')) as [OwnerCommandJob];
Object.assign(job.spec.template.spec.containers[0], { image, args: process.argv.slice(2) });
const name = read(['create', '--output', 'name', '--filename', '-'], JSON.stringify(job));

const logged = show(['logs', '--follow', '--pod-running-timeout=2m', name]);
const completed = show(['wait', '--for=condition=complete', '--timeout=15s', name]);
process.exit(logged && completed ? 0 : 1);
