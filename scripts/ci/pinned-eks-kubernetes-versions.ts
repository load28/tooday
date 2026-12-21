export type EksKubernetesVersionsSource = {
  readonly commit: string;
  readonly path: string;
  readonly sha256: string;
};

export const eksKubernetesVersions: EksKubernetesVersionsSource = {
  commit: '24be9285eda48b5757e4c4a31a027bde218365e4',
  path: 'latest/ug/versioning/kubernetes-versions.adoc',
  sha256: '4a1afd7ac267375404840608c2630fddf9b6320859f44d94c1d6c54490a4363e',
};
