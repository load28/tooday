export const RELOAD_ON_MISSING_ENTRY_SCRIPT = `
addEventListener(
  'error',
  ({ target }) => {
    if (!(target instanceof HTMLScriptElement && target.src.startsWith(location.origin + '/'))) return;
    const reloadedKey = 'tooday:reloaded:' + target.src;
    if (sessionStorage.getItem(reloadedKey)) return;
    sessionStorage.setItem(reloadedKey, '1');
    location.reload();
  },
  true,
);
`;
