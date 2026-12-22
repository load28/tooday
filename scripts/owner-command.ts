import { join } from 'node:path';
import { type Fields, readResources } from './ci/rendered-manifest.ts';

type Container = Fields & { image: string; args?: readonly string[] };
type OwnerCommandJob = Fields & { readonly spec: { readonly template: { readonly spec: { readonly containers: [Container] } } } };

const template = join(import.meta.dir, '../deploy/k8s/operations/owner-command-job.yaml');

const kubectl = (args: readonly string[], stdin = ''): string => {
  const { success, stdout } = Bun.spawnSync(['kubectl', '--namespace', 'tooday', ...args], {
    stdin: Buffer.from(stdin),
    stderr: 'inherit',
  });
  if (!success) process.exit(1);
  return stdout.toString().trim();
};

const deployedImage = 'jsonpath={.spec.template.spec.containers[?(@.name=="bff")].image}';
const image = kubectl(['get', 'deployment', 'bff', '--output', deployedImage]);

const [job] = readResources(template) as [OwnerCommandJob];
const [container] = job.spec.template.spec.containers;
container.image = image;
container.args = process.argv.slice(2);

const name = kubectl(['create', '--output', 'name', '--filename', '-'], JSON.stringify(job));
console.error(name);
const outcome = kubectl([
  'wait',
  name,
  '--for=jsonpath={.status.conditions[0].status}=True',
  '--timeout=6m',
  '--output=jsonpath={.status.conditions[0].type}',
]);
console.log(kubectl(['logs', name]));
process.exit(outcome === 'SuccessCriteriaMet' ? 0 : 1);
