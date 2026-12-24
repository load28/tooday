p='apps/bff/src/modules/auth/adapters/sql.ts'; s=open(p).read()
a="""    const row = await this.db
      .selectFrom('refresh_tokens')
      .select('token_hash')
      .where('session_id', '=', sessionId)
      .where('superseded_at', 'is', null)
      .where('expires_at', '>', new Date())
      .executeTakeFirst();
    return row !== undefined;
"""
b="""    const last = await this.db
      .selectFrom('refresh_tokens')
      .select(['expires_at', 'absolute_expires_at'])
      .where('session_id', '=', sessionId)
      .where('superseded_at', 'is', null)
      .executeTakeFirst();
    if (!last) return false;
    return !isRefreshTokenExpired({ expiresAt: last.expires_at.getTime(), absoluteExpiresAt: last.absolute_expires_at.getTime() }, Date.now());
"""
assert s.count(a)==1
open(p,'w').write(s.replace(a,b))
