let reopening = false;

export function reopenPage(): void {
  if (reopening) return;
  reopening = true;
  window.location.reload();
}
