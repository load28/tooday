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
      if (leaving) return;
      const reloadedKey = 'tooday:reloaded:' + target.src;
      if (sessionStorage.getItem(reloadedKey)) return;
      sessionStorage.setItem(reloadedKey, '1');
      location.reload();
    },
    true,
  );
}
`;
