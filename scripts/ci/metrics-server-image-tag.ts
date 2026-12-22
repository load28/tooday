import { type ImageTag, readOnlyImageTag } from './image-tag.ts';
import type { Read } from './markdown-table.ts';
import type { Fields } from './rendered-manifest.ts';

export const readMetricsServerImageTag = (documents: readonly Fields[]): Read<ImageTag> =>
  readOnlyImageTag(documents, {
    path: ['image', 'tag'],
    product: 'metrics-server',
    reason: '로컬 클러스터는 이 태그의 릴리스 매니페스트만 설치해서, 다른 값이 있으면 운영과 갈라진다',
  });
