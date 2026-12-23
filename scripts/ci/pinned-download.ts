import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

export type PinnedFile = { readonly url: string; readonly sha256: string; readonly accept?: string };

export type PinnedOutput = PinnedFile & { readonly output: string };

export type Saved = { readonly messages: readonly string[] } | { readonly errors: readonly string[] };

export type DownloadFailure = 'unavailable' | 'mismatch';

type Download = { readonly content: Uint8Array } | { readonly error: string; readonly failure: DownloadFailure };

type Attempt = { readonly download: Download; readonly transient: boolean };

export type RetryPolicy = { readonly delaysMs: readonly number[]; readonly timeoutMs: number };

const defaultPolicy: RetryPolicy = { delaysMs: [2_000, 4_000, 8_000, 16_000, 32_000, 64_000], timeoutMs: 30_000 };

const transientStatuses: readonly number[] = [408, 429, 500, 502, 503, 504];

const commitShaPattern = /^[0-9a-f]{40}$/;

export const commitShaError = (commit: string): string | undefined =>
  commitShaPattern.test(commit) ? undefined : `commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)})`;

export const digestError = (expected: string, content: Uint8Array): string | undefined => {
  const actual = createHash('sha256').update(content).digest('hex');
  return actual === expected ? undefined : `sha256이 정확히 ${expected}이어야 한다(지금: ${actual})`;
};

const contentOf = async (response: Response, { url, sha256 }: PinnedFile): Promise<Attempt> => {
  if (!response.ok) {
    const error = `${url}: HTTP ${response.status}로 받지 못했다`;
    return { download: { error, failure: 'unavailable' }, transient: transientStatuses.includes(response.status) };
  }
  const content = new Uint8Array(await response.arrayBuffer());
  const error = digestError(sha256, content);
  const download: Download =
    error === undefined
      ? { content }
      : { error: `${url}: ${error} — 고정한 원문과 다른 파일은 쓰지 않는다`, failure: 'mismatch' };
  return { download, transient: false };
};

const attempt = (file: PinnedFile, timeoutMs: number): Promise<Attempt> =>
  fetch(file.url, {
    headers: file.accept === undefined ? {} : { Accept: file.accept },
    signal: AbortSignal.timeout(timeoutMs),
  })
    .then((response) => contentOf(response, file))
    .catch((error: Error) => ({
      download: { error: `${file.url}: 받을 수 없다: ${error.message}`, failure: 'unavailable' },
      transient: true,
    }));

export const downloadPinned = async (file: PinnedFile, policy: RetryPolicy = defaultPolicy): Promise<Download> => {
  const { download, transient } = await attempt(file, policy.timeoutMs);
  const [delayMs, ...delaysMs] = policy.delaysMs;
  if ('content' in download || !transient || delayMs === undefined) return download;
  console.error(`${delayMs / 1000}초 뒤에 다시 받는다(남은 횟수 ${policy.delaysMs.length}): ${download.error}`);
  await Bun.sleep(delayMs);
  return downloadPinned(file, { ...policy, delaysMs });
};

const save = ({ url, sha256, output }: PinnedOutput, content: Uint8Array): string => {
  writeFileSync(output, content);
  return `${url}: sha256 ${sha256}이 일치하는 ${content.length}바이트를 ${output}에 저장했다`;
};

export const savePinned = async (files: readonly PinnedOutput[], policy: RetryPolicy = defaultPolicy): Promise<Saved> => {
  const downloads = await Promise.all(files.map(async (file) => ({ file, download: await downloadPinned(file, policy) })));
  const errors = downloads.flatMap(({ download }) => ('error' in download ? [download.error] : []));
  if (errors.length > 0) return { errors };
  return { messages: downloads.flatMap(({ file, download }) => ('content' in download ? [save(file, download.content)] : [])) };
};
