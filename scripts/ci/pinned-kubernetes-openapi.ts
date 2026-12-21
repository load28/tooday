export type KubernetesOpenApiSource = {
  readonly kubernetesVersion: string;
  readonly tag: string;
  readonly path: string;
  readonly sha256: string;
};

export const kubernetesOpenApi: KubernetesOpenApiSource = {
  kubernetesVersion: '1.36',
  tag: 'v1.36.8',
  path: 'api/openapi-spec/v3/api__v1_openapi.json',
  sha256: 'a3cbb14c08e7832e80776e717a5658a178dccb3562cc5c1238193634b6985ff8',
};
