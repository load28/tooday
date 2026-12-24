export const RESTORED_DOCUMENT_SCRIPT = `
addEventListener('pagehide', ({ persisted }) => {
  if (persisted) document.documentElement.style.visibility = 'hidden';
});
addEventListener('pageshow', ({ persisted }) => {
  if (persisted) location.reload();
});
`;
