import * as v from 'valibot';
import { isoDateSchema, isoTimeSchema } from './fields';
for (const d of ['2026-02-30', '2026-04-31', '2026-02-32', '2026-13-01']) console.log('## 입력 스키마', d, v.is(isoDateSchema, d));
for (const t of ['', '24:00', '09:00:30', '9:00']) console.log('## 입력 스키마', JSON.stringify(t), v.is(isoTimeSchema, t));
