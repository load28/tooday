export type KubernetesOpenApiSource = {
  readonly kubernetesVersion: string;
  readonly tag: string;
  readonly path: string;
  readonly sha256: string;
};

export const kubernetesOpenApi: KubernetesOpenApiSource = {
  kubernetesVersion: '1.37',
  tag: 'v1.37.4',
  path: 'api/openapi-spec/v3/api__v1_openapi.json',
  sha256: 'd09ab224a98fb9c0e7fd128b6f395f66b23d43b6635272109dcaaafc4a3dd9c9',
};
