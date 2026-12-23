import { savePinned } from './pinned-download.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [url, sha256, output] = process.argv.slice(2);
if (url === undefined || sha256 === undefined || output === undefined) {
  fail(['받을 주소, 고정한 sha256, 저장할 파일 경로를 차례로 인자로 준다']);
}

const saved = await savePinned([{ url, sha256, output }]);
if ('errors' in saved) fail(saved.errors);
for (const message of saved.messages) console.log(message);
