export type KubernetesOpenApiSource = {
  readonly kubernetesVersion: string;
  readonly tag: string;
  readonly path: string;
  readonly sha256: string;
};

export const kubernetesOpenApi: KubernetesOpenApiSource = {
  kubernetesVersion: '1.33',
  tag: 'v1.33.13',
  path: 'api/openapi-spec/v3/api__v1_openapi.json',
  sha256: '752ac7998862d2b1dc2d1faf6cbcee39b386797765af6411910bdde3efb85c03',
};
