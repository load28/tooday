type Sheet = { close: () => void };

const sheets: Sheet[] = [];
const listeners = new Set<() => void>();

function changed() {
  for (const listener of [...listeners]) listener();
}

export function registerOpenSheet(close: () => void): () => void {
  const sheet: Sheet = { close };
  sheets.push(sheet);
  changed();
  return () => {
    const index = sheets.indexOf(sheet);
    if (index === -1) return;
    sheets.splice(index, 1);
    changed();
  };
}

export function isAnySheetOpen(): boolean {
  return sheets.length > 0;
}

export function closeTopSheet(): boolean {
  const top = sheets.at(-1);
  if (!top) return false;
  top.close();
  return true;
}

export function subscribeOpenSheets(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
