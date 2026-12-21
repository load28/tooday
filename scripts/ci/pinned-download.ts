import { createHash } from 'node:crypto';

export type PinnedFile = { readonly url: string; readonly sha256: string };

export type Download = { readonly content: Uint8Array } | { readonly error: string };

const commitShaPattern = /^[0-9a-f]{40}$/;

export const commitShaError = (commit: string): string | undefined =>
  commitShaPattern.test(commit) ? undefined : `commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)})`;

export const digestError = (expected: string, content: Uint8Array): string | undefined => {
  const actual = createHash('sha256').update(content).digest('hex');
  return actual === expected ? undefined : `sha256이 정확히 ${expected}이어야 한다(지금: ${actual})`;
};

const contentOf = async (response: Response, { url, sha256 }: PinnedFile): Promise<Download> => {
  if (!response.ok) return { error: `${url}: HTTP ${response.status}로 받지 못했다` };
  const content = new Uint8Array(await response.arrayBuffer());
  const error = digestError(sha256, content);
  return error === undefined ? { content } : { error: `${url}: ${error} — 고정한 원문과 다른 파일은 쓰지 않는다` };
};

export const downloadPinned = (file: PinnedFile): Promise<Download> =>
  fetch(file.url).then(
    (response) => contentOf(response, file),
    (error: Error) => ({ error: `${file.url}: 받을 수 없다: ${error.message}` }),
  );
