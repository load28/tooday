import type { ResourceKind } from './rendered-manifest.ts';

export type Workload = ResourceKind & { readonly podSpecPath: readonly string[] };

const podTemplateSpec = ['spec', 'template', 'spec'];

export const workloads: readonly Workload[] = [
  { apiVersion: 'apps/v1', kind: 'Deployment', podSpecPath: podTemplateSpec },
  { apiVersion: 'apps/v1', kind: 'ReplicaSet', podSpecPath: podTemplateSpec },
  { apiVersion: 'apps/v1', kind: 'StatefulSet', podSpecPath: podTemplateSpec },
  { apiVersion: 'apps/v1', kind: 'DaemonSet', podSpecPath: podTemplateSpec },
  { apiVersion: 'batch/v1', kind: 'Job', podSpecPath: podTemplateSpec },
  { apiVersion: 'batch/v1', kind: 'CronJob', podSpecPath: ['spec', 'jobTemplate', 'spec', 'template', 'spec'] },
  { apiVersion: 'v1', kind: 'Pod', podSpecPath: ['spec'] },
  { apiVersion: 'v1', kind: 'ReplicationController', podSpecPath: podTemplateSpec },
];
