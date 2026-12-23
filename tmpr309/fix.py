p='apps/web/src/app/session-cookies.ts';s=open(p).read()
i=s.index("  let started = false;");j=s.index("export function replaceCookies")
s=s[:i]+"""  let result: Promise<T> | undefined;
  let finished = false;
  const run = () => {
    result = work(taken.signal).finally(() => {
      finished = true;
    });
    return result;
  };
  try {
    return await navigator.locks.request(COOKIE_LOCK_NAME, options, run);
  } catch {
    if (!result) return run();
    if (finished) return result;
    taken.abort();
    throw new CookiesTakenError();
  }
}

"""+s[j:]
open(p,'w').write(s)
