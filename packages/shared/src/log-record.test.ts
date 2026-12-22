import { expect, it } from 'bun:test';
import { buildLogRecord } from './log-record';

it('로그 한 줄의 칸 이름과 순서를 지키고, 호출자 필드는 예약 칸을 덮어쓰지 못한다 (T243)', () => {
  const fields = { level: 'info', userId: 'u1', time: 'x', message: '읽지 못했다', empty: undefined, instance: 'forged' };

  expect(JSON.stringify(buildLogRecord('error', 'event', fields, 'T', 'pod-1'))).toBe(
    '{"level":"error","time":"T","message":"event","instance":"pod-1","field_level":"info","userId":"u1","field_time":"x","field_message":"읽지 못했다","field_instance":"forged"}',
  );
  expect(JSON.stringify(buildLogRecord('error', 'event', { userId: 'u1' }, 'T'))).toBe(
    '{"level":"error","time":"T","message":"event","userId":"u1"}',
  );
});
