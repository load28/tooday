import re
p='apps/bff/src/platform/redis/subscription.ts'; s=open(p).read()
a="""        try {
          await answered('unsubscribe', client.unsubscribe(channel));
        } catch {
          // 이미 구독이 풀린 연결
        }
"""; assert a in s
s=s.replace(a,"        await this.clear();\n")
s=s.replace("  private resubscribe(): Promise<void> {","""  private async clear(): Promise<void> {
    try {
      await answered('unsubscribe', this.deps.client.unsubscribe(this.deps.channel));
    } catch {}
  }

  private resubscribe(): Promise<void> {""")
open(p,'w').write(s)
