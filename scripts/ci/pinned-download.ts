import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

export type PinnedFile = { readonly url: string; readonly sha256: string; readonly accept?: string };

export type PinnedOutput = PinnedFile & { readonly output: string };

export type Saved = { readonly messages: readonly string[] } | { readonly errors: readonly string[] };

export type DownloadFailure = 'unavailable' | 'mismatch';

type Download = { readonly content: Uint8Array } | { readonly error: string; readonly failure: DownloadFailure };

const commitShaPattern = /^[0-9a-f]{40}$/;

export const commitShaError = (commit: string): string | undefined =>
  commitShaPattern.test(commit) ? undefined : `commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)})`;

export const digestError = (expected: string, content: Uint8Array): string | undefined => {
  const actual = createHash('sha256').update(content).digest('hex');
  return actual === expected ? undefined : `sha256이 정확히 ${expected}이어야 한다(지금: ${actual})`;
};

const contentOf = async (response: Response, { url, sha256 }: PinnedFile): Promise<Download> => {
  if (!response.ok) return { error: `${url}: HTTP ${response.status}로 받지 못했다`, failure: 'unavailable' };
  const content = new Uint8Array(await response.arrayBuffer());
  const error = digestError(sha256, content);
  return error === undefined
    ? { content }
    : { error: `${url}: ${error} — 고정한 원문과 다른 파일은 쓰지 않는다`, failure: 'mismatch' };
};

export const downloadPinned = (file: PinnedFile): Promise<Download> =>
  fetch(file.url, { headers: file.accept === undefined ? {} : { Accept: file.accept } })
    .then((response) => contentOf(response, file))
    .catch((error: Error) => ({ error: `${file.url}: 받을 수 없다: ${error.message}`, failure: 'unavailable' }));

const save = ({ url, sha256, output }: PinnedOutput, content: Uint8Array): string => {
  writeFileSync(output, content);
  return `${url}: sha256 ${sha256}이 일치하는 ${content.length}바이트를 ${output}에 저장했다`;
};

export const savePinned = async (files: readonly PinnedOutput[]): Promise<Saved> => {
  const downloads = await Promise.all(files.map(async (file) => ({ file, download: await downloadPinned(file) })));
  const errors = downloads.flatMap(({ download }) => ('error' in download ? [download.error] : []));
  if (errors.length > 0) return { errors };
  return { messages: downloads.flatMap(({ file, download }) => ('content' in download ? [save(file, download.content)] : [])) };
};
