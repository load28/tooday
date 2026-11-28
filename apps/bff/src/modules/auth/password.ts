/**
 * 로그인 타이밍 균일화용 고정 더미 해시(T051) — `Bun.password.hash`의 기본 파라미터
 * (argon2id, m=65536, t=2, p=1)로 만든 값이라 실제 사용자 검증과 같은 비용이 든다.
 * 어떤 비밀번호와도 일치하지 않게 버려진 임의 문자열로 만들었다.
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=2,p=1$n0TPLK3cAcITsSAo/DfjbdiwfujXskGanbwSnev5KLs$mxc86c+hSjyeH9eMW64dkEzgU6P+5HSI+UPydTK0Mlw';

/**
 * 비밀번호를 검증한다. 사용자가 없으면(hash=null) 더미 해시로 같은 비용의 검증을 한 번 수행하고
 * false를 돌려준다 — 응답 시간으로 가입 여부가 드러나지 않게 한다.
 */
export async function verifyPasswordUniformly(password: string, hash: string | null): Promise<boolean> {
  if (hash === null) {
    await Bun.password.verify(password, DUMMY_PASSWORD_HASH);
    return false;
  }
  return Bun.password.verify(password, hash);
}
