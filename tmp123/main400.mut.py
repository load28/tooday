B='apps/bff/src/platform/redis-sync-broker.ts';M='apps/bff/src/platform/sync-message.ts'
TEST='''cd apps/bff; tsc --noEmit -p . >/tmp/ts 2>&1 || { echo "(fail) TYPE tsc"; grep -o "error.*" /tmp/ts | head -2 | sed 's/^/(fail) TYPE /'; exit 1; }; bun test src/platform/ src/multi-instance.test.ts src/auth-abuse.test.ts 2>&1'''
OLD="  v.object({ ...envelope, type: v.literal('seat-taken'), leaseId: syncIdSchema }),\n"
NEW=''
ALL=[
('새 종류를 스키마에만 더함',M,OLD,OLD+"  v.object({ ...envelope, type: v.literal('renamed') }),\n"),
('새 종류를 스키마에만 더함(필드 있음)',M,OLD,OLD+"  v.object({ ...envelope, type: v.literal('renamed'), leaseId: syncIdSchema }),\n"),
('한 종류의 case를 지움(change)',B,("    case 'change':\n      local.notify(event.userId);\n      break;\n",""),None),
('한 종류의 case를 지움(revoked)',B,("    case 'revoked':\n      local.publishSessionsRevoked(event.userId);\n      break;\n",""),None),
('한 종류의 case를 지움(seat-taken)',B,("    case 'seat-taken':\n      local.publishSeatTaken(event);\n      break;\n",""),None),
('break 하나 빠뜨림',B,("      local.publishSessionsRevoked(event.userId);\n      break;\n","      local.publishSessionsRevoked(event.userId);\n"),None),
('폐기를 변경으로 전함',B,"      local.publishSessionsRevoked(event.userId);\n","      local.notify(event.userId);\n"),
('내 Pod에 안 전함',B,"    deliverTo(this.local, event);\n",""),
('다른 Pod에 안 보냄',B,"    this.publish({ v: 1, origin: this.instanceId, ...event });\n",""),
('받은 것을 안 전함',B,"    deliverTo(this.local, message);\n",""),
('받은 것을 다시 퍼뜨림',B,"    deliverTo(this.local, message);\n","    this.broadcast(message);\n"),
('자기가 보낸 것을 또 받음',B,"|| message.origin === this.instanceId",""),
('자리 알림을 폐기로 보냄',B,"this.broadcast({ type: 'seat-taken', ...seat });","this.broadcast({ type: 'revoked', userId: seat.userId });"),
('Omit을 합집합에 바로(분배 안 함)',M,"WithoutEnvelope<SyncMessage>;","Omit<SyncMessage, 'v' | 'origin'>;"),
]

MUTANTS=ALL[:2]+[('한 종류의 case를 지움(change)',B,("      case 'change':\n        this.local.notify(message.userId);\n        break;\n",""),None),('한 종류의 case를 지움(revoked)',B,("      case 'revoked':\n        this.local.publishSessionsRevoked(message.userId);\n        break;\n",""),None),('한 종류의 case를 지움(seat-taken)',B,("      case 'seat-taken':\n        this.local.publishSeatTaken(message);\n        break;\n",""),None)]
