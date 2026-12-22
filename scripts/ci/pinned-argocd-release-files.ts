export type ArgoCdReleaseFile = { readonly path: string; readonly sha256: string };

export type ArgoCdReleaseFiles = {
  readonly toolVersions: ArgoCdReleaseFile;
  readonly testedKubernetesVersions: ArgoCdReleaseFile;
};

export const argoCdReleaseFiles: ArgoCdReleaseFiles = {
  toolVersions: {
    path: 'hack/tool-versions.sh',
    sha256: '15cbdf347000bec0cd5f583c62b32b6750c3470050a40393b2c1adf322db6ffd',
  },
  testedKubernetesVersions: {
    path: 'docs/operator-manual/tested-kubernetes-versions.md',
    sha256: 'abe144e381377f14bef614743d76de69a60a0ec49cd5904304160ec5ea337395',
  },
};
