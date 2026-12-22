import { join } from 'node:path';
import { type Fields, readResources } from './ci/rendered-manifest.ts';

type Container = Fields & { image: string; args?: readonly string[] };
type OwnerCommandJob = Fields & { readonly spec: { readonly template: { readonly spec: { readonly containers: [Container] } } } };

const template = join(import.meta.dir, '../deploy/k8s/operations/owner-command-job.yaml');
const kubectl = ['kubectl', '--namespace', 'tooday'] as const;

const read = (args: readonly string[], stdin = ''): string => {
  const { success, stdout } = Bun.spawnSync([...kubectl, ...args], { stdin: Buffer.from(stdin), stderr: 'inherit' });
  if (!success) process.exit(1);
  return stdout.toString().trim();
};

const image = read(['get', 'deployment', 'bff', '--output', 'jsonpath={.spec.template.spec.containers[?(@.name=="bff")].image}']);

const [job] = readResources(template) as [OwnerCommandJob];
const [container] = job.spec.template.spec.containers;
container.image = image;
container.args = process.argv.slice(2);

const name = read(['create', '--output', 'name', '--filename', '-'], JSON.stringify(job));
console.error(name);
const outcome = read([
  'wait',
  name,
  '--for=jsonpath={.status.conditions[0].status}=True',
  '--timeout=6m',
  '--output=jsonpath={.status.conditions[0].type}',
]);
console.log(read(['logs', name]));
process.exit(outcome === 'SuccessCriteriaMet' ? 0 : 1);
