#!/bin/bash
id="$1"
export BFF_PUBLIC_URL=https://api.example.com BFF_INTERNAL_URL=http://127.0.0.1:3002
export NODE_ENV=production BFF_ALLOWED_ORIGINS=https://web.example.com BFF_TRUSTED_PROXY_HOPS=1
export BFF_JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n') BFF_EMAIL_HASH_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
docker run -d --name hb --network host --env DATABASE_URL --env REDIS_URL --env BFF_ALLOWED_ORIGINS --env BFF_TRUSTED_PROXY_HOPS --env BFF_JWT_SECRET --env BFF_EMAIL_HASH_SECRET tooday-bff
docker run -d --name hw --network host --env BFF_PUBLIC_URL --env BFF_INTERNAL_URL tooday-web
for u in http://127.0.0.1:3002/ready http://127.0.0.1:3000/robots.txt; do for i in $(seq 40); do curl -sf -o /dev/null $u && break; sleep 0.5; done; done
for path in / /today /no-such-page /no/such/deep.txt /assets/none.js /login; do
  curl -s -o /dev/null -D h.txt http://127.0.0.1:3000$path
  echo "HEAD $id $path: $(head -1 h.txt | tr -d '\r') location=$(grep -i '^location:' h.txt | cut -d' ' -f2- | tr -d '\r')"
  for h in x-content-type-options referrer-policy permissions-policy strict-transport-security content-security-policy; do echo "HEAD $id $path   $h: $(grep -ic "^$h:" h.txt)개"; done
done
docker rm -f hb hw > /dev/null
