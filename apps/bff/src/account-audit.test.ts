import { describe, expect, it } from 'bun:test';
import { changePasswordResponseSchema } from '@tooday/shared';
import {
  bearer,
  NATIVE_CLIENT_HEADERS,
  postJson,
  SIGNUP_BODY,
  setup,
  setupSql,
  signup,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import { ownerDatabase, storedAuditEvents } from '#bff/platform/db/testing';
import { recordingLogger } from '#bff/platform/testing';

describe('보안 이벤트 로그 (T051 D, v1.6)', () => {
  const capture = () => {
    const { lines, logger } = recordingLogger();
    return { lines, logger, security: () => lines.filter(({ fields }) => fields?.category === 'security') };
  };
  const REQUEST_ID = 'req-d-0001-abcdef';

  it('changePassword → auth_password_changed (requestId·userId·ip), 비밀번호·토큰은 로그에 없다', async () => {
    const { lines, logger, security } = capture();
    const { app } = setup({ trustedProxyHops: 1 }, { logger });
    const { token } = await signup(app);
    const clientIp = '203.0.113.50';
    const res = await app.request(
      trpcPath('auth.changePassword'),
      postJson({
        input: { currentPassword: SIGNUP_BODY.password, newPassword: 'brand-new-password-9' },
        headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Client': 'native', 'X-Forwarded-For': clientIp },
      }),
    );
    expect(res.status).toBe(200);
    const events = security().filter((e) => e.message === 'auth_password_changed');
    expect(events).toHaveLength(1);
    expect(events[0]?.fields?.requestId).toBe(REQUEST_ID);
    expect(typeof events[0]?.fields?.userId).toBe('string');
    expect(events[0]?.fields?.ip).toBe(clientIp);

    const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
    const dump = JSON.stringify(lines);
    for (const secret of [
      SIGNUP_BODY.password,
      'brand-new-password-9',
      token,
      body.tokens?.accessToken ?? 'x-none',
      body.tokens?.refreshToken ?? 'x-none',
    ]) {
      expect(dump).not.toContain(secret);
    }
    expect(dump).not.toContain(SIGNUP_BODY.email);
  });

  it('재확인 실패(403)에는 성공 이벤트가 남지 않는다', async () => {
    const { logger, security } = capture();
    const { app } = setup({}, { logger });
    const { token } = await signup(app);
    await app.request(
      trpcPath('auth.changePassword'),
      postJson({ input: { currentPassword: 'wrong-password', newPassword: 'new-password-1' }, headers: bearer(token) }),
    );
    await app.request(
      trpcPath('auth.deleteAccount'),
      postJson({ input: { password: 'wrong-password' }, headers: bearer(token) }),
    );
    // signup의 auth_signup은 남을 수 있다 — 재확인 실패로 계정 보호 성공 이벤트가 생기면 안 된다
    const names = security().map((e) => e.message);
    expect(names).not.toContain('auth_password_changed');
    expect(names).not.toContain('auth_logout_all');
    expect(names).not.toContain('auth_account_deleted');
  });

  it('logoutAll → auth_logout_all', async () => {
    const { lines, logger, security } = capture();
    const { app, users } = setup({ trustedProxyHops: 1 }, { logger });
    const { token, user } = await signup(app);
    const clientIp = '203.0.113.51';
    const res = await app.request(
      trpcPath('auth.logoutAll'),
      postJson({
        input: undefined,
        headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Forwarded-For': clientIp },
      }),
    );
    expect(res.status).toBe(200);
    const events = security().filter((e) => e.message === 'auth_logout_all');
    expect(events).toHaveLength(1);
    expect(events[0]?.fields?.requestId).toBe(REQUEST_ID);
    expect(events[0]?.fields?.ip).toBe(clientIp);
    expect(JSON.stringify(lines)).not.toContain(token);
    expect(security().find((e) => e.message === 'auth_signup')?.fields).not.toHaveProperty('requestId');
    expect(users.auditEvents).toEqual([
      { event: 'auth_signup', userId: user.id, requestId: null },
      { event: 'auth_logout_all', userId: user.id, requestId: REQUEST_ID },
    ]);
  });

  it('deleteAccount → auth_account_deleted — userId만 남고 이메일·비밀번호는 없다', async () => {
    const { lines, logger, security } = capture();
    const { app } = setup({ trustedProxyHops: 1 }, { logger });
    const { token } = await signup(app);
    const clientIp = '203.0.113.52';
    const res = await app.request(
      trpcPath('auth.deleteAccount'),
      postJson({
        input: { password: SIGNUP_BODY.password },
        headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Forwarded-For': clientIp },
      }),
    );
    expect(res.status).toBe(200);
    const events = security().filter((e) => e.message === 'auth_account_deleted');
    expect(events).toHaveLength(1);
    expect(events[0]?.fields).toMatchObject({ category: 'security', requestId: REQUEST_ID, ip: clientIp });
    expect(typeof events[0]?.fields?.userId).toBe('string');
    const dump = JSON.stringify(lines);
    expect(dump).not.toContain(SIGNUP_BODY.password);
    expect(dump).not.toContain(SIGNUP_BODY.email);
    expect(dump).not.toContain(token);
  });
});

describe('감사 기록 (PostgreSQL)', () => {
  const NEW_PASSWORD = 'brand-new-password-9';
  const changePassword = {
    path: 'auth.changePassword',
    input: { currentPassword: SIGNUP_BODY.password, newPassword: NEW_PASSWORD },
  };
  const logoutAll = { path: 'auth.logoutAll', input: undefined };
  const deleteAccount = { path: 'auth.deleteAccount', input: { password: SIGNUP_BODY.password } };

  async function auditedApp() {
    const { app, refreshTokens } = await setupSql({ logRequests: true, trustedProxyHops: 1 });
    const signedUp = await signup(app);
    const signupEvent = {
      event: 'auth_signup' as const,
      userId: signedUp.user.id,
      requestId: signedUp.res.headers.get('x-request-id'),
    };
    const call = ({ path, input }: { path: string; input: unknown }, token = signedUp.token) =>
      app.request(
        trpcPath(path),
        postJson({ input, headers: { ...bearer(token), ...NATIVE_CLIENT_HEADERS, 'X-Forwarded-For': '203.0.113.60' } }),
      );
    return { refreshTokens, signedUp, signupEvent, call };
  }

  it('비밀번호 변경·모두 로그아웃·계정 삭제는 그 응답의 요청 id로 남고, 이메일·비밀번호·토큰·IP는 없다', async () => {
    const { signedUp, signupEvent, call } = await auditedApp();
    const userId = signedUp.user.id;

    const changed = await call(changePassword);
    expect(changed.status).toBe(200);
    const { tokens } = await unwrapTrpcData({ res: changed, schema: changePasswordResponseSchema });
    const deleted = await call({ ...deleteAccount, input: { password: NEW_PASSWORD } }, tokens?.accessToken ?? '');
    expect(deleted.status).toBe(200);

    const owner = await ownerDatabase();
    const rows = await owner.selectFrom('audit_events').selectAll().orderBy('occurred_at').execute();
    expect(rows.map((row) => ({ event: row.event, userId: row.user_id, requestId: row.request_id }))).toEqual([
      signupEvent,
      { event: 'auth_password_changed', userId, requestId: changed.headers.get('x-request-id') },
      { event: 'auth_account_delete_started', userId, requestId: deleted.headers.get('x-request-id') },
      { event: 'auth_account_deleted', userId, requestId: deleted.headers.get('x-request-id') },
    ]);
    const dump = JSON.stringify(rows);
    const secrets = [
      SIGNUP_BODY.email,
      SIGNUP_BODY.password,
      NEW_PASSWORD,
      signedUp.token,
      signedUp.refreshToken,
      tokens?.accessToken ?? 'x-none',
      tokens?.refreshToken ?? 'x-none',
      '203.0.113.60',
    ];
    for (const secret of secrets) expect(dump).not.toContain(secret);
  });

  it('모든 기기에서 로그아웃은 auth_logout_all 하나로 남는다', async () => {
    const { signedUp, signupEvent, call } = await auditedApp();
    const res = await call(logoutAll);
    expect(res.status).toBe(200);
    expect(await storedAuditEvents()).toEqual([
      signupEvent,
      { event: 'auth_logout_all', userId: signedUp.user.id, requestId: res.headers.get('x-request-id') },
    ]);
  });

  for (const { request, event } of [
    { request: changePassword, event: 'auth_password_changed' as const },
    { request: logoutAll, event: 'auth_logout_all' as const },
    { request: deleteAccount, event: 'auth_account_delete_started' as const },
  ]) {
    it(`${request.path}가 users를 바꾼 뒤 세션 폐기에서 실패해 500이어도 ${event}는 남는다`, async () => {
      const { refreshTokens, signedUp, signupEvent, call } = await auditedApp();
      refreshTokens.revokeAllForUser = () => Promise.reject(new Error('redis down'));

      const res = await call(request);

      expect(res.status).toBe(500);
      expect(await storedAuditEvents()).toEqual([
        signupEvent,
        { event, userId: signedUp.user.id, requestId: res.headers.get('x-request-id') },
      ]);
    });
  }
});
