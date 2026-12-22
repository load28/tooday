#!/usr/bin/env bash
# 로컬 분산 환경(T068) — kind 클러스터에 BFF·웹을 각 3개 Pod로 올리고 운영과 같은 순서로 배포한다.
#
#   scripts/local-cluster.sh up        클러스터 생성(없으면) + metrics-server + 배포
#   scripts/local-cluster.sh deploy    이미지 빌드 → kind 적재 → 마이그레이션 Job → 앱 롤아웃
#   scripts/local-cluster.sh status    Pod·Job 상태
#   scripts/local-cluster.sh rollout   요청을 보내는 동안 BFF를 롤링 재시작해 실패 응답 수를 센다
#   scripts/local-cluster.sh argocd    Argo CD 설치 + 로컬 Application 등록(GitHub 저장소를 동기화)
#   scripts/local-cluster.sh down      클러스터 삭제
#
# 필요: docker, kind, kubectl, bun. 브라우저: http://localhost:3000 (BFF는 http://localhost:3002).
# 호스트의 docker compose 인프라(infra:up)와 포트 3000·3002가 겹치는 dev 서버는 먼저 끈다.
set -euo pipefail

CLUSTER=tooday
NAMESPACE=tooday
CONTEXT="kind-${CLUSTER}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OVERLAY="$ROOT/deploy/k8s/overlays/local"
KUBECTL=(kubectl --context "$CONTEXT")

log() { printf '\033[1;34m[local-cluster]\033[0m %s\n' "$*"; }

require() {
  for tool in "$@"; do
    command -v "$tool" >/dev/null || { echo "$tool이 필요하다." >&2; exit 1; }
  done
}

cluster_exists() { kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; }

version_of() { bun "$ROOT/scripts/local-cluster-version.ts" "$@"; }

require_node_version() {
  local expected="$1" actual
  actual="$("${KUBECTL[@]}" get nodes -o jsonpath='{range .items[*]}{.status.nodeInfo.kubeletVersion}{"\n"}{end}' | sort -u)"
  if [[ "$actual" != "$expected" ]]; then
    echo "클러스터 $CLUSTER의 노드 버전이 $expected여야 한다(지금: ${actual//$'\n'/, }). deploy/local/kind.yaml 노드 이미지의 태그와 다이제스트가 같은 이미지의 것인지 확인하고, down으로 지운 뒤 up으로 다시 만든다." >&2
    exit 1
  fi
}

up() {
  require docker kind kubectl bun
  local node_version metrics_server_version
  node_version="$(version_of node "$ROOT/deploy/local/kind.yaml")"
  metrics_server_version="$(version_of metrics-server "$ROOT/deploy/terraform/metrics-server-values.yaml")"
  if cluster_exists; then
    log "클러스터 $CLUSTER가 이미 있다."
  else
    log "kind 클러스터 생성(쿠버네티스 $node_version)"
    kind create cluster --config "$ROOT/deploy/local/kind.yaml"
  fi
  require_node_version "$node_version"
  log "metrics-server $metrics_server_version 설치(HPA용)"
  "${KUBECTL[@]}" apply \
    -f "https://github.com/kubernetes-sigs/metrics-server/releases/download/${metrics_server_version}/components.yaml" >/dev/null
  # kind 노드의 kubelet 인증서는 자체 서명이다
  "${KUBECTL[@]}" -n kube-system patch deployment metrics-server --type=json \
    -p='[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]' >/dev/null 2>&1 || true
  deploy
}

deploy() (
  require docker kind kubectl
  cluster_exists || { echo "클러스터가 없다. 먼저 up을 실행한다." >&2; exit 1; }
  log "이미지 빌드"
  docker build -q -f "$ROOT/apps/bff/Dockerfile" -t tooday-bff:local "$ROOT" >/dev/null
  docker build -q -f "$ROOT/apps/web/Dockerfile" -t tooday-web:local "$ROOT" >/dev/null
  log "kind에 이미지 적재"
  kind load docker-image --name "$CLUSTER" tooday-bff:local tooday-web:local >/dev/null

  manifest="$(mktemp)"
  trap 'rm -f "$manifest"' EXIT
  "${KUBECTL[@]}" kustomize "$OVERLAY" >"$manifest"

  # Argo CD의 sync wave 순서를 흉내 낸다: 인프라·설정(-1) → 마이그레이션 Job(0) → 앱(1)
  log "인프라·설정 적용"
  "${KUBECTL[@]}" delete job bff-migrate -n "$NAMESPACE" --ignore-not-found >/dev/null 2>&1 || true
  "${KUBECTL[@]}" apply -f "$manifest" -l 'app.kubernetes.io/name notin (bff,web,bff-migrate)' >/dev/null
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout status statefulset/postgres --timeout=180s
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout status deployment/redis --timeout=180s

  log "마이그레이션 Job"
  "${KUBECTL[@]}" apply -f "$manifest" -l 'app.kubernetes.io/name=bff-migrate' >/dev/null
  "${KUBECTL[@]}" -n "$NAMESPACE" wait --for=condition=complete job/bff-migrate --timeout=300s
  "${KUBECTL[@]}" -n "$NAMESPACE" logs job/bff-migrate | tail -1

  log "앱 롤아웃"
  "${KUBECTL[@]}" apply -f "$manifest" >/dev/null
  # 같은 태그(local)로 다시 빌드했으면 새 이미지를 쓰도록 재시작한다
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout restart deployment/bff deployment/web >/dev/null
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout status deployment/bff --timeout=300s
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout status deployment/web --timeout=300s
  status
  log "준비 완료 — 웹 http://localhost:3000, BFF http://localhost:3002/ready"
)

status() {
  "${KUBECTL[@]}" -n "$NAMESPACE" get pods -o wide
  "${KUBECTL[@]}" -n "$NAMESPACE" get jobs
}

rollout() {
  require curl
  local url="http://localhost:3002/health" results loop_pid
  results="$(mktemp)"
  log "BFF 롤링 재시작 중 $url 에 초당 약 20개 요청을 보낸다"
  (
    while true; do
      curl -s -o /dev/null -m 2 -w '%{http_code}\n' "$url" >>"$results" || echo 000 >>"$results"
      sleep 0.05
    done
  ) &
  loop_pid=$!
  sleep 1
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout restart deployment/bff >/dev/null
  "${KUBECTL[@]}" -n "$NAMESPACE" rollout status deployment/bff --timeout=300s >/dev/null
  # 마지막 옛 Pod의 종료(drain)가 끝날 때까지 조금 더 본다
  sleep 8
  kill "$loop_pid" 2>/dev/null || true
  wait "$loop_pid" 2>/dev/null || true
  log "요청 $(wc -l <"$results" | tr -d ' ')개 중 실패 $(grep -vc '^200$' "$results" || true)개 (상태별: $(sort "$results" | uniq -c | tr -s ' ' | tr '\n' ','))"
  rm -f "$results"
}

argocd() {
  require kubectl bun
  local argocd_version
  argocd_version="$(version_of argocd "$ROOT/deploy/terraform/argocd-values.yaml")"
  log "Argo CD $argocd_version 설치"
  "${KUBECTL[@]}" create namespace argocd --dry-run=client -o yaml | "${KUBECTL[@]}" apply -f - >/dev/null
  "${KUBECTL[@]}" apply -n argocd --server-side --force-conflicts \
    -f "https://raw.githubusercontent.com/argoproj/argo-cd/${argocd_version}/manifests/install.yaml" >/dev/null
  "${KUBECTL[@]}" -n argocd rollout status deployment/argocd-server --timeout=300s
  "${KUBECTL[@]}" apply -f "$ROOT/deploy/argocd/local.yaml"
  log "관리자 비밀번호: $("${KUBECTL[@]}" -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d)"
  log "UI: kubectl --context $CONTEXT -n argocd port-forward svc/argocd-server 8080:443 → https://localhost:8080 (admin)"
}

down() {
  require kind
  kind delete cluster --name "$CLUSTER"
}

case "${1:-}" in
  up) up ;;
  deploy) deploy ;;
  status) status ;;
  rollout) rollout ;;
  argocd) argocd ;;
  down) down ;;
  *)
    sed -n '2,12p' "$0"
    exit 1
    ;;
esac
