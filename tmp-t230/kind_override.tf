resource "helm_release" "aws_load_balancer_controller" {
  count = var.install_lbc ? 1 : 0
  wait  = false
}

resource "helm_release" "metrics_server" {
  set = [
    { name = "args[0]", value = "--kubelet-insecure-tls" },
    { name = "replicas", value = tostring(var.metrics_server_replicas) },
  ]
}
