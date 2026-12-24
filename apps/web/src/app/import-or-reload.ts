export async function importOrReload<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await load();
  } catch (error) {
    signal?.throwIfAborted();
    const reloadedKey = `tooday:reloaded:${String(error)}`;
    if (typeof window === 'undefined' || window.sessionStorage.getItem(reloadedKey)) throw error;
    window.sessionStorage.setItem(reloadedKey, '1');
    window.location.reload();
    return new Promise(() => {});
  }
}
