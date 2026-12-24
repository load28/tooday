import { afterEach, expect, it, vi } from 'vitest';
import { importOrReload } from '@/app/import-or-reload';
import { memoryStorage } from '@/app/memory-storage.fixture';

const missing = (file: string) => async () => {
  throw new TypeError(`Failed to fetch dynamically imported module: ${file}`);
};

function openDocument() {
  const location = { reload: vi.fn() };
  vi.stubGlobal('window', { location, sessionStorage: memoryStorage() });
  return location;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('받은 코드를 그대로 돌려주고 문서를 새로 열지 않는다', async () => {
  const location = openDocument();
  expect(await importOrReload(async () => 'code')).toBe('code');
  expect(location.reload).not.toHaveBeenCalled();
});

it('받지 못하면 문서를 한 번 새로 열고 끝나지 않으며, 같은 파일을 또 받지 못하면 그 오류를 던진다', async () => {
  const location = openDocument();
  const settled = vi.fn();
  importOrReload(missing('/a.js')).then(settled, settled);
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledTimes(1));
  await expect(importOrReload(missing('/a.js'))).rejects.toThrow('/a.js');
  expect(location.reload).toHaveBeenCalledTimes(1);
  expect(settled).not.toHaveBeenCalled();
});

it('새 버전의 다른 파일을 받지 못하면 다시 한 번 새로 연다', async () => {
  const location = openDocument();
  void importOrReload(missing('/a.js'));
  void importOrReload(missing('/b.js'));
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledTimes(2));
});

it('기다리던 화면을 이미 떠났으면 새로 열지 않는다', async () => {
  const location = openDocument();
  await expect(importOrReload(missing('/a.js'), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(location.reload).not.toHaveBeenCalled();
});

it('서버에서는 오류를 그대로 던진다', async () => {
  await expect(importOrReload(missing('/a.js'))).rejects.toThrow('/a.js');
});
