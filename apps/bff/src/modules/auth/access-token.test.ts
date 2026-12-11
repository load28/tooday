import { describe, expect, it } from 'bun:test';
import { createAccessTokenService } from '#bff/modules/auth/access-token';

const CLAIMS = { userId: '00000000-0000-0000-0000-000000000001', sessionId: '00000000-0000-0000-0000-0000000000aa' };

describe('createAccessTokenService', () => {
  it('서명한 토큰을 검증하면 클레임(userId+sid)을 돌려준다', async () => {
    const service = createAccessTokenService({ secret: 'secret', ttlMs: 60_000 });
    const token = await service.sign(CLAIMS);
    expect(token.split('.')).toHaveLength(3); // JWT 형태
    expect(await service.verify(token)).toMatchObject(CLAIMS);
  });

  it('만료된 토큰은 null', async () => {
    const service = createAccessTokenService({ secret: 'secret', ttlMs: -60_000 });
    expect(await service.verify(await service.sign(CLAIMS))).toBeNull();
  });

  it('다른 시크릿으로 서명된 토큰은 null (변조 방지)', async () => {
    const signer = createAccessTokenService({ secret: 'secret-a', ttlMs: 60_000 });
    const verifier = createAccessTokenService({ secret: 'secret-b', ttlMs: 60_000 });
    expect(await verifier.verify(await signer.sign(CLAIMS))).toBeNull();
  });

  it('토큰이 아닌 문자열은 null', async () => {
    const service = createAccessTokenService({ secret: 'secret', ttlMs: 60_000 });
    expect(await service.verify('not-a-jwt')).toBeNull();
  });

  it('서명한 토큰에 iat(초)를 넣고 검증으로 돌려준다', async () => {
    const service = createAccessTokenService({ secret: 'secret', ttlMs: 60_000 });
    const before = Math.floor(Date.now() / 1000);
    const claims = await service.verify(await service.sign(CLAIMS));
    const after = Math.floor(Date.now() / 1000);
    expect(claims?.iat).toBeGreaterThanOrEqual(before);
    expect(claims?.iat).toBeLessThanOrEqual(after);
  });

  describe('키 회전 (T051 D) — 이전 키는 검증에만', () => {
    it('이전 키로 서명된 토큰은 회전 중 검증 통과, 이전 키를 빼면 실패', async () => {
      const oldService = createAccessTokenService({ secret: 'old-secret', ttlMs: 60_000 });
      const tokenFromOldKey = await oldService.sign(CLAIMS);

      const rotating = createAccessTokenService({ secret: 'new-secret', previousSecret: 'old-secret', ttlMs: 60_000 });
      expect(await rotating.verify(tokenFromOldKey)).toMatchObject(CLAIMS);

      const afterRotation = createAccessTokenService({ secret: 'new-secret', ttlMs: 60_000 });
      expect(await afterRotation.verify(tokenFromOldKey)).toBeNull();
    });

    it('서명은 항상 현재 키 — 이전 키만 아는 검증기는 새 토큰을 거부한다', async () => {
      const rotating = createAccessTokenService({ secret: 'new-secret', previousSecret: 'old-secret', ttlMs: 60_000 });
      const fresh = await rotating.sign(CLAIMS);
      expect(await createAccessTokenService({ secret: 'new-secret', ttlMs: 60_000 }).verify(fresh)).toMatchObject(CLAIMS);
      expect(await createAccessTokenService({ secret: 'old-secret', ttlMs: 60_000 }).verify(fresh)).toBeNull();
    });

    it('이전 키로도 만료 토큰은 거부, 어느 키와도 안 맞으면 거부', async () => {
      const expiredOld = await createAccessTokenService({ secret: 'old-secret', ttlMs: -60_000 }).sign(CLAIMS);
      const rotating = createAccessTokenService({ secret: 'new-secret', previousSecret: 'old-secret', ttlMs: 60_000 });
      expect(await rotating.verify(expiredOld)).toBeNull();
      const foreign = await createAccessTokenService({ secret: 'other-secret', ttlMs: 60_000 }).sign(CLAIMS);
      expect(await rotating.verify(foreign)).toBeNull();
    });
  });

  describe('Pod 사이 시계 오차 (T064)', () => {
    const T0 = 1_800_000_000_000;
    const at = (ms: number) => () => ms;

    it('시계가 몇 초 앞선 Pod가 발급한 토큰도 받아들인다', async () => {
      const podA = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0 + 2_000) });
      const podB = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0) });
      const token = await podA.sign({ userId: 'u1', sessionId: 's1' });
      expect(await podB.verify(token)).toMatchObject({ userId: 'u1', sessionId: 's1' });
    });

    it('허용 오차보다 먼 미래에 발급된 토큰은 거절한다', async () => {
      const future = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0 + 30_000) });
      const present = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0) });
      expect(await present.verify(await future.sign({ userId: 'u1', sessionId: 's1' }))).toBeNull();
    });

    it('만료는 오차 안이면 받아들이고, 오차를 넘으면 거절한다', async () => {
      const signer = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0) });
      const token = await signer.sign({ userId: 'u1', sessionId: 's1' });
      const slightlyLate = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0 + 62_000) });
      const late = createAccessTokenService({ secret: 's', ttlMs: 60_000, now: at(T0 + 70_000) });
      expect(await slightlyLate.verify(token)).not.toBeNull();
      expect(await late.verify(token)).toBeNull();
    });
  });
});
