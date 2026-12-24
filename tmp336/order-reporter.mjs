import { appendFileSync } from 'node:fs';
export default class {
  onTestCaseResult(t) {
    appendFileSync('/tmp/order.txt', `${t.module.relativeModuleId}|${t.name}\n`);
  }
}
