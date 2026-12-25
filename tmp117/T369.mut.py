F='packages/shared/src/fields.ts';K='packages/shared/src/task.ts';I='packages/shared/src/insights.ts'
TEST='cd packages/shared; bun test'
C='!Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoDate)'
MUTANTS=[('바꾸지 않음',F,C,C),
('늘 받음',F,C,'true'),
('읽히기만 하면 받음',F,C,'!Number.isNaN(date.getTime())'),
('달만 봄(2월 30일은 거절)이 아니라 해만 봄',F,'startsWith(isoDate)','startsWith(isoDate.slice(0, 4))'),
('2월을 늘 29일로',F,C,"Number(isoDate.slice(8)) <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(isoDate.slice(5, 7)) - 1]!"),
('4년마다 윤년',F,C,"Number(isoDate.slice(8)) <= [31, Number(isoDate.slice(0, 4)) % 4 ? 28 : 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(isoDate.slice(5, 7)) - 1]!"),
('100년은 늘 평년',F,C,"Number(isoDate.slice(8)) <= [31, Number(isoDate.slice(0, 4)) % 4 || Number(isoDate.slice(0, 4)) % 100 === 0 ? 28 : 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(isoDate.slice(5, 7)) - 1]!"),
('생성만 옛 스키마',K,'  date: isoDateRequestSchema,','  date: isoDateSchema,'),
('수정만 옛 스키마',K,'v.optional(isoDateRequestSchema)','v.optional(isoDateSchema)'),
('from만 옛 스키마',K,'from: isoDateRequestSchema','from: isoDateSchema'),
('to만 옛 스키마',K,'to: isoDateRequestSchema','to: isoDateSchema'),
('오늘만 옛 스키마',I,'today: isoDateRequestSchema','today: isoDateSchema'),
('답까지 좁힘',K,'  date: isoDateSchema,','  date: isoDateRequestSchema,'),
]
