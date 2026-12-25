export const RELOAD_ON_MISSING_ENTRY_SCRIPT = `
{
  const { nonce } = document.currentScript;
  let leaving = false;
  addEventListener('beforeunload', () => { leaving = true; });
  addEventListener(
    'error',
    ({ target }) => {
      const sentWithDocument = target instanceof HTMLScriptElement && target.nonce === nonce;
      if (!sentWithDocument) return;
      const reloadedKey = 'tooday:reloaded:' + target.src;
      if (sessionStorage.getItem(reloadedKey)) return;
      addEventListener('load', () => {
        if (leaving) return;
        sessionStorage.setItem(reloadedKey, '1');
        location.reload();
      });
    },
    true,
  );
}
`;
