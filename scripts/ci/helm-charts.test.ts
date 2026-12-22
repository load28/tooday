import { describe, expect, test } from 'bun:test';
import { appVersionResult, archiveFile, helmCharts, type PinnedHelmChart, readChart } from './helm-charts.ts';
import pinnedHelmCharts from './pinned-helm-charts.json';

const pin: PinnedHelmChart = { repository: 'https://charts.example.com', chart: 'app', version: '1.2.3', sha256: '' };
const metadata = (appVersion: unknown, rest: Record<string, unknown> = {}) => ({
  name: 'app',
  version: '1.2.3',
  appVersion,
  ...rest,
});
const summary = (appVersion: string, tag: string) => `차트 app 1.2.3의 appVersion ${appVersion}, 덮은 이미지 태그 ${tag}`;

describe('appVersionResult', () => {
  test.each([
    ['v3.6.6', 'v3.6.7'],
    ['v3.6.7', 'v3.6.7'],
    ['v3.6.9', 'v3.6.10'],
    ['0.9.0', 'v0.9.2'],
  ])('appVersion %s, 태그 %s: 같은 마이너이고 패치가 낮지 않으면 통과한다', (appVersion, tag) => {
    expect(appVersionResult(metadata(appVersion), pin, tag)).toEqual({
      pass: `${summary(appVersion, tag)}: 같은 마이너이고 태그의 패치가 appVersion보다 낮지 않다`,
    });
  });

  test.each([
    ['v3.6.8', 'v3.6.7'],
    ['v3.6.10', 'v3.6.9'],
    ['0.9.3', 'v0.9.2'],
  ])('appVersion %s, 태그 %s: 태그의 패치가 낮으면 오류', (appVersion, tag) => {
    expect(appVersionResult(metadata(appVersion), pin, tag)).toEqual({
      error: `${summary(appVersion, tag)}: 태그의 패치가 appVersion보다 낮다 — 차트가 고른 버전보다 오래된 이미지가 깔린다`,
    });
  });

  test.each([
    ['v3.5.7', 'v3.6.7'],
    ['v3.7.0', 'v3.6.7'],
    ['v2.6.6', 'v3.6.7'],
    ['v4.6.6', 'v3.6.7'],
    ['v3.6.6', 'v3.60.6'],
  ])('appVersion %s, 태그 %s: 주·부 번호가 다르면 오류', (appVersion, tag) => {
    expect(appVersionResult(metadata(appVersion), pin, tag)).toEqual({
      error: `${summary(appVersion, tag)}: 마이너가 같아야 한다 — 차트 템플릿은 appVersion 마이너의 매니페스트를 따른다`,
    });
  });

  test.each([
    undefined,
    null,
    3.6,
    '',
    '3.6',
    'v3.6.6-rc1',
    'v3.6.6+b1',
    'vv3.6.6',
    ' v3.6.6',
    'v3.6.6\n',
    'v03.6.6',
    'v3.06.6',
    'v3.6.06',
  ])('appVersion %j: 정확한 버전이 아니면 판정하지 않는다', (appVersion) => {
    expect(appVersionResult(metadata(appVersion), pin, 'v3.6.7')).toEqual({
      error: `appVersion과 이미지 태그가 [v]<주>.<부>.<패치> 꼴이어야 한다(지금: ${JSON.stringify(appVersion)}, "v3.6.7") — 판정하지 않는다`,
    });
  });

  test.each(['', 'latest', 'v3.6', 'v3.6.7-rc1', 'v3.6.7@sha256:0'])(
    '이미지 태그 %j: 정확한 버전이 아니면 판정하지 않는다',
    (tag) => {
      expect(appVersionResult(metadata('v3.6.6'), pin, tag)).toEqual({
        error: `appVersion과 이미지 태그가 [v]<주>.<부>.<패치> 꼴이어야 한다(지금: "v3.6.6", ${JSON.stringify(tag)}) — 판정하지 않는다`,
      });
    },
  );

  test.each([{ name: 'other' }, { name: undefined }, { version: '1.2.4' }, { version: undefined }])(
    '묶음 안의 차트가 고정한 차트가 아니면 오류: %j',
    (rest) => {
      const { name, version } = metadata('v3.6.6', rest);
      expect(appVersionResult(metadata('v3.6.6', rest), pin, 'v3.6.7')).toEqual({
        error: `차트 묶음이 app 1.2.3이어야 한다(지금: ${JSON.stringify(name)} ${JSON.stringify(version)})`,
      });
    },
  );
});

describe('readChart', () => {
  const archive = (files: Record<string, string>) => new Bun.Archive(files, { compress: 'gzip' }).bytes();
  const missing = { error: '차트 묶음에 객체 문서 하나로 된 app/Chart.yaml이 있어야 한다' };

  test('하위 차트가 아니라 그 차트의 Chart.yaml을 읽는다', async () => {
    const files = { 'app/charts/sub/Chart.yaml': 'name: sub\n', 'app/Chart.yaml': 'name: app\n' };
    expect(await readChart(await archive(files), pin)).toEqual({ value: { name: 'app' } });
  });

  const unreadable: readonly Record<string, string>[] = [
    { 'app/charts/sub/Chart.yaml': 'name: sub\n' },
    { 'app/Chart.yaml': 'name: app\n---\nname: app\n' },
    { 'app/Chart.yaml': 'app\n' },
  ];
  test.each(unreadable)('그 파일이 없거나 객체 문서 하나가 아니면 오류: %j', async (files) => {
    expect(await readChart(await archive(files), pin)).toEqual(missing);
  });
});

test('저장소 값: 고정 파일의 모든 차트를 검사 표가 다룬다', () => {
  expect<readonly string[]>(helmCharts.map(({ release }) => release)).toEqual(Object.keys(pinnedHelmCharts));
});

test('저장소 값: 릴리스마다 제 차트를 고정하고, 주소는 그 버전의 릴리스 자산이고, 저장할 이름이 겹치지 않는다', () => {
  const [argocd, metricsServer] = helmCharts;
  expect(helmCharts.map(archiveFile)).toEqual(['argocd.tgz', 'metrics_server.tgz']);
  expect(helmCharts.map(({ pin: { chart } }) => chart)).toEqual(['argo-cd', 'metrics-server']);
  expect(argocd?.archiveUrl).toEndWith(
    `/argoproj/argo-helm/releases/download/argo-cd-${argocd?.pin.version}/argo-cd-${argocd?.pin.version}.tgz`,
  );
  expect(metricsServer?.archiveUrl).toEndWith(
    `/kubernetes-sigs/metrics-server/releases/download/metrics-server-helm-chart-${metricsServer?.pin.version}/metrics-server-${metricsServer?.pin.version}.tgz`,
  );
});
