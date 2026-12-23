L='apps/bff/src/platform/db/app-login.ts'; G='apps/bff/src/migrate.ts'; K='scripts/ci/check-app-connection-limit.ts'; I='apps/bff/src/index.ts'
SUITES={
'limit':([
 ('한도를 걸지 않기',L,'        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n',''),
 ('새 계정에만 걸기',L,'if (rows.length === 0) await sql`create role ${sql.id(user)}`.execute(tx);','if (rows.length === 0) await sql`create role ${sql.id(user)} connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}`.execute(tx); if (rows.length === 0) await sql`select 1 as x`.execute(tx);'),
 ('한도 없음을 걸기',L,'${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n','-1\n'),
 ('다른 한도를 걸기',L,'${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n','${sql.lit(APP_LOGIN_CONNECTION_LIMIT - 1)}\n'),
 ('로그에 한도 빼기',G,'      connectionLimit: APP_LOGIN_CONNECTION_LIMIT,\n',''),
 ('로그에 서버 값 대신 계정의 한도',G,'await serverConnectionLimit(db)','APP_LOGIN_CONNECTION_LIMIT'),
 ('검사: maxSurge 빼기',K,'(maxReplicas + maxSurge) * poolSize','maxReplicas * poolSize'),
 ('검사: 풀 크기 빼기',K,'(maxReplicas + maxSurge) * poolSize','(maxReplicas + maxSurge) * 10'),
 ('검사: 같으면 실패',K,'needed > APP','needed >= APP'),
 ('검사: 이름을 보지 않기',K,'resource.kind === kind && metadataOf(resource).name === workloadName','resource.kind === kind'),
 ('검사: 둘이면 첫째 쓰기',K,' || found.length !== 1',''),
 ('검사: 실패해도 0으로 끝내기',K,'  process.exit(1);\n',''),
],'cd apps/bff && bun test src/platform/db/app-login.test.ts src/migrate.test.ts && cd ../.. && bun test ./scripts/ci/check-app-connection-limit.test.ts'),
'redisboot':([
 ('서버를 켠 뒤 server_started 전에 확인',I,"await assertRedisCredentials(config.redisUrl, { logger });\n",''),
],'cd apps/bff && bun test src/index.test.ts'),
}
