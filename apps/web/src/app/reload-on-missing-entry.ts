export const RELOAD_ON_MISSING_ENTRY_SCRIPT = `
{
  const { nonce } = document.currentScript;
  const reloadOnce = (file) => {
    const reloadedKey = 'tooday:reloaded:' + file;
    if (sessionStorage.getItem(reloadedKey)) return;
    sessionStorage.setItem(reloadedKey, '1');
    location.reload();
  };
  addEventListener(
    'error',
    ({ target }) => {
      const sentWithDocument = target instanceof HTMLScriptElement && target.nonce === nonce;
      if (sentWithDocument) addEventListener('load', () => reloadOnce(target.src));
    },
    true,
  );
}
`;
