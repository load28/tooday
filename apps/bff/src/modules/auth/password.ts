import { BoundedSemaphore, SemaphoreRejectedError } from '#bff/platform/bounded-semaphore';
import type { LimitsConfig } from '#bff/platform/config/limits';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { createThrottledWarn } from '#bff/platform/log-throttle';
import type { Logger } from '#bff/platform/logging';

/**
 * 로그인 타이밍 균일화용 고정 더미 해시(T051) — `Bun.password.hash`의 기본 파라미터
 * (argon2id, m=65536, t=2, p=1)로 만든 값이라 실제 사용자 검증과 같은 비용이 든다.
 * 어떤 비밀번호와도 일치하지 않게 버려진 임의 문자열로 만들었다.
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=2,p=1$n0TPLK3cAcITsSAo/DfjbdiwfujXskGanbwSnev5KLs$mxc86c+hSjyeH9eMW64dkEzgU6P+5HSI+UPydTK0Mlw';

/** argon2 해시·검증 — 저장소는 이 포트로만 비밀번호를 다룬다(동시성 제한을 한곳에서 건다, T052 C) */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}

/** 제한 없는 기본 구현 — 테스트와 하위 호환용. 운영 조립(index.ts)은 createBoundedPasswordHasher로 감싼다. */
export const unboundedPasswordHasher: PasswordHasher = {
  hash: (password) => Bun.password.hash(password),
  verify: (password, hash) => Bun.password.verify(password, hash),
};

/** 대기 2초를 넘기면 503 (T052 C) */
export const PASSWORD_HASH_MAX_WAIT_MS = 2_000;

export interface BoundedPasswordHasherOptions {
  maxWaitMs?: number;
  /** 실제 해시 구현 — 테스트가 느린 가짜를 넣는다 */
  inner?: PasswordHasher;
  /** 거절 경고(password_hash_busy)를 남길 로거 — 빠뜨리면 타입 검사가 잡도록 필수 */
  logger: Pick<Logger, 'warn'>;
}

/**
 * argon2 동시성 제한 (T052 C). 해시 1회가 64MB라 분산된 동시 로그인이 몰리면 OOM이 난다.
 * 인스턴스당 동시 실행 concurrency개, 대기 queueLimit개로 메모리 상한을 고정하고,
 * 대기열이 차거나 maxWaitMs를 넘기면 DomainError(SERVER_BUSY → 503 + Retry-After: 1)를 던진다.
 * 거절 경고는 1분에 한 번(공격 중 로그 폭주 방지) — 거절 이유(queue_full·wait_timeout)는 원인이 같은 포화라 창 하나를 같이 쓴다.
 */
export function createBoundedPasswordHasher(
  { passwordHash }: Pick<LimitsConfig, 'passwordHash'>,
  { maxWaitMs = PASSWORD_HASH_MAX_WAIT_MS, inner = unboundedPasswordHasher, logger }: BoundedPasswordHasherOptions,
): PasswordHasher {
  const semaphore = new BoundedSemaphore({ ...passwordHash, maxWaitMs });
  const warnBusy = createThrottledWarn<'password_hash_busy'>({ logger });
  const run = async <T>(task: () => Promise<T>): Promise<T> => {
    try {
      return await semaphore.run(task);
    } catch (error) {
      if (error instanceof SemaphoreRejectedError) {
        warnBusy('password_hash_busy', { reason: error.reason });
        throw new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);
      }
      throw error;
    }
  };
  return {
    hash: (password) => run(() => inner.hash(password)),
    verify: (password, hash) => run(() => inner.verify(password, hash)),
  };
}

/**
 * 비밀번호를 검증한다. 사용자가 없으면(hash=null) 더미 해시로 같은 비용의 검증을 한 번 수행하고
 * false를 돌려준다 — 응답 시간으로 가입 여부가 드러나지 않게 한다. 더미 검증도 같은 제한을 받는다.
 */
export async function verifyPasswordUniformly(
  password: string,
  hash: string | null,
  hasher: PasswordHasher = unboundedPasswordHasher,
): Promise<boolean> {
  if (hash === null) {
    await hasher.verify(password, DUMMY_PASSWORD_HASH);
    return false;
  }
  return hasher.verify(password, hash);
}
