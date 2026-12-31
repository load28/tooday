import * as v from 'valibot';

/** userId(UUID)·instanceId를 담는 작은 JSON — 이보다 크면 우리 메시지가 아니다 */
const MAX_MESSAGE_LENGTH = 512;

const syncIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64));

const envelope = {
  v: v.literal(1),
  userId: syncIdSchema,
  /** 발행한 인스턴스 — 자기 메시지는 이미 로컬로 전달했으므로 무시한다 */
  origin: syncIdSchema,
};

const syncMessageSchema = v.variant('type', [
  v.object({ ...envelope, type: v.literal('change') }),
  v.object({ ...envelope, type: v.literal('revoked') }),
  v.object({ ...envelope, type: v.literal('seat-taken'), leaseId: syncIdSchema }),
]);

export type SyncMessage = v.InferOutput<typeof syncMessageSchema>;
type WithoutEnvelope<Message> = Message extends SyncMessage ? Omit<Message, 'v' | 'origin'> : never;
export type SyncEvent = WithoutEnvelope<SyncMessage>;

/** 채널 메시지 검증 — 형식이 다르면 버린다(다른 용도의 PUBLISH나 손상된 메시지가 오동작을 일으키지 않게) */
export function parseSyncMessage(raw: string): SyncMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_LENGTH) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = v.safeParse(syncMessageSchema, value);
  return result.success ? result.output : null;
}
