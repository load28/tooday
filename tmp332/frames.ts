import { appendFileSync } from 'node:fs';
import { expect } from 'vitest';

const soon = globalThis.setImmediate;
const file = process.env.FRAMES;
if (file && typeof document !== 'undefined') {
  let asked = false;
  let last = '';
  new MutationObserver(() => {
    if (asked) return;
    asked = true;
    const name = expect.getState().currentTestName;
    soon(() => {
      asked = false;
      const now = document.body.innerHTML;
      if (now !== last) appendFileSync(file, `${name}\t${now.replace(/\s+/g, ' ')}\n`);
      last = now;
    });
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}
