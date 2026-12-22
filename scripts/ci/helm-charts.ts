import { readImageTag } from './argocd-support.ts';
import type { ImageTag } from './image-tag.ts';
import type { Read } from './markdown-table.ts';
import { readMetricsServerImageTag } from './metrics-server-image-tag.ts';
import pinnedHelmCharts from './pinned-helm-charts.json';
import { type Fields, parseResources } from './rendered-manifest.ts';

export type PinnedHelmChart = {
  readonly repository: string;
  readonly chart: string;
  readonly version: string;
  readonly sha256: string;
};

export type HelmChart = {
  readonly release: keyof typeof pinnedHelmCharts;
  readonly pin: PinnedHelmChart;
  readonly archiveUrl: string;
  readonly valuesFile: string;
  readonly readImageTag: (documents: readonly Fields[]) => Read<ImageTag>;
};

export type Result = { readonly pass: string } | { readonly error: string };

type Version = { readonly major: number; readonly minor: number; readonly patch: number };

const { argocd, metrics_server: metricsServer } = pinnedHelmCharts;

export const helmCharts: readonly HelmChart[] = [
  {
    release: 'argocd',
    pin: argocd,
    archiveUrl: `https://github.com/argoproj/argo-helm/releases/download/argo-cd-${argocd.version}/argo-cd-${argocd.version}.tgz`,
    valuesFile: 'argocd-values.yaml',
    readImageTag,
  },
  {
    release: 'metrics_server',
    pin: metricsServer,
    archiveUrl: `https://github.com/kubernetes-sigs/metrics-server/releases/download/metrics-server-helm-chart-${metricsServer.version}/metrics-server-${metricsServer.version}.tgz`,
    valuesFile: 'metrics-server-values.yaml',
    readImageTag: readMetricsServerImageTag,
  },
];

export const archiveFile = ({ release }: Pick<HelmChart, 'release'>): string => `${release}.tgz`;

const versionPattern = /^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

const readVersion = (value: unknown): Version | undefined => {
  const match = typeof value === 'string' ? versionPattern.exec(value) : null;
  return match === null ? undefined : { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
};

export const readChart = async (archive: Uint8Array, { chart }: Pick<PinnedHelmChart, 'chart'>): Promise<Read<Fields>> => {
  const path = `${chart}/Chart.yaml`;
  const file = (await new Bun.Archive(archive).files()).get(path);
  const [metadata, ...otherDocuments] = file === undefined ? [] : parseResources(await file.text());
  return metadata === undefined || otherDocuments.length > 0
    ? { error: `차트 묶음에 객체 문서 하나로 된 ${path}이 있어야 한다` }
    : { value: metadata };
};

export const appVersionResult = (metadata: Fields, pin: PinnedHelmChart, imageTag: string): Result => {
  const { name, version, appVersion } = metadata;
  if (name !== pin.chart || version !== pin.version) {
    return {
      error: `차트 묶음이 ${pin.chart} ${pin.version}이어야 한다(지금: ${JSON.stringify(name)} ${JSON.stringify(version)})`,
    };
  }
  const app = readVersion(appVersion);
  const image = readVersion(imageTag);
  if (app === undefined || image === undefined) {
    return {
      error: `appVersion과 이미지 태그가 [v]<주>.<부>.<패치> 꼴이어야 한다(지금: ${JSON.stringify(appVersion)}, ${JSON.stringify(imageTag)}) — 판정하지 않는다`,
    };
  }
  const summary = `차트 ${pin.chart} ${pin.version}의 appVersion ${String(appVersion)}, 덮은 이미지 태그 ${imageTag}`;
  if (app.major !== image.major || app.minor !== image.minor) {
    return { error: `${summary}: 마이너가 같아야 한다 — 차트 템플릿은 appVersion 마이너의 매니페스트를 따른다` };
  }
  return app.patch <= image.patch
    ? { pass: `${summary}: 같은 마이너이고 태그의 패치가 appVersion보다 낮지 않다` }
    : { error: `${summary}: 태그의 패치가 appVersion보다 낮다 — 차트가 고른 버전보다 오래된 이미지가 깔린다` };
};
