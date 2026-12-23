#!/usr/bin/env bash
set -uo pipefail
kind version; kubectl version --client | head -1
kind create cluster --config deploy/local/kind.yaml --wait 180s 2>&1 | tail -3
k() { kubectl --context kind-tooday "$@"; }
k -n kube-system get ds kindnet -o jsonpath='{.spec.template.spec.containers[0].image}'; echo
docker run -d --name db --network kind busybox:1.37 sh -c 'echo db > /tmp/index.html; httpd -f -p 5432 -h /tmp' >/dev/null
DB=$(docker inspect -f '{{.NetworkSettings.Networks.kind.IPAddress}}' db)
k create ns t
cat <<Y | k -n t apply -f -
apiVersion: v1
kind: Pod
metadata: { name: bff, labels: { app: bff } }
spec: { containers: [{ name: c, image: "busybox:1.37", command: ["sh","-c","echo bff > /tmp/index.html; httpd -f -p 8080 -h /tmp"] }] }
---
apiVersion: v1
kind: Pod
metadata: { name: web, labels: { app: web } }
spec: { containers: [{ name: c, image: "busybox:1.37", command: ["sh","-c","echo web > /tmp/index.html; httpd -f -p 8080 -h /tmp"] }] }
---
apiVersion: v1
kind: Service
metadata: { name: web }
spec: { selector: { app: web }, ports: [{ port: 8080 }] }
Y
k -n t wait --for=condition=Ready pod/bff pod/web --timeout=120s
WEB=$(k -n t get pod web -o jsonpath='{.status.podIP}'); BFF=$(k -n t get pod bff -o jsonpath='{.status.podIP}')
get() { k -n t exec "$1" -- wget -q -T 3 -O- "http://$2" 2>/dev/null | tr -d '\n' || true; }
probe() { printf '%s: bff->db=[%s] web->db=[%s] bff->webIP=[%s] bff->web(DNS)=[%s] web->bffIP=[%s]\n' "$1" "$(get bff $DB:5432)" "$(get web $DB:5432)" "$(get bff $WEB:8080)" "$(get bff web:8080)" "$(get web $BFF:8080)"; }
probe '규칙 없음'
cat <<Y | k -n t apply -f -
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: deny }
spec: { podSelector: {}, policyTypes: ["Egress"] }
Y
sleep 5; probe '모두 나가기 금지'
cat <<Y | k -n t apply -f -
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: bff-egress }
spec:
  podSelector: { matchLabels: { app: bff } }
  policyTypes: ["Egress"]
  egress: [{ to: [{ ipBlock: { cidr: "$DB/32" } }], ports: [{ port: 5432 }] }]
Y
sleep 5; probe 'bff만 DB 주소와 포트로 나감'
cat <<Y | k -n t apply -f -
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: dns }
spec:
  podSelector: {}
  policyTypes: ["Egress"]
  egress:
    - to: [{ namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: kube-system } }, podSelector: { matchLabels: { k8s-app: kube-dns } } }]
      ports: [{ port: 53, protocol: UDP }, { port: 53, protocol: TCP }]
    - to: [{ podSelector: { matchLabels: { app: web } } }]
      ports: [{ port: 8080 }]
Y
sleep 5; probe 'DNS와 web도 허용'
k -n t delete netpol --all; sleep 5; probe '규칙 지움'
cat <<Y | k -n t apply -f -
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: { name: bff-ingress }
spec: { podSelector: { matchLabels: { app: bff } }, policyTypes: ["Ingress"], ingress: [] }
Y
sleep 5; probe 'bff로 들어오기 금지'
