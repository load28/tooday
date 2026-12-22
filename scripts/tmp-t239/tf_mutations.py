import pathlib, re, subprocess, sys

shard, shards = int(sys.argv[1]), int(sys.argv[2])
T = 'terraform'
L = 'tflint'
V = 'fluent-bit-collector-values.yaml'
TOP = 'rbac:\n  create: false\n'
DEP = '  depends_on = [module.container_log_collector_identity]'
SRC = '  source_policy_documents = [data.aws_iam_policy_document.container_logs_write.json]\n'
RES = 'resources:\n  requests:\n    cpu: 50m\n    memory: 64Mi\n  limits:\n    memory: 256Mi\n'
M = [
    ('retention default 90', 'variables.tf', 'default     = 120', 'default     = 90', T),
    ('retention default 150', 'variables.tf', 'default     = 120', 'default     = 150', T),
    ('retention accepts 90', 'variables.tf', 'contains([120,', 'contains([90, 120,', T),
    ('retention accepts anything from 92', 'variables.tf', 'contains([120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.container_log_retention_days)', 'var.container_log_retention_days >= 92', T),
    ('deletion protection removed', 'container-logs.tf', '  deletion_protection_enabled = true\n', '', T),
    ('deletion protection false', 'container-logs.tf', 'deletion_protection_enabled = true', 'deletion_protection_enabled = false', T),
    ('retention not set on the group', 'container-logs.tf', '  retention_in_days           = var.container_log_retention_days\n', '', T),
    ('policy adds CreateLogGroup', 'container-logs.tf', '"logs:PutLogEvents"]', '"logs:PutLogEvents", "logs:CreateLogGroup"]', T),
    ('policy logs:*', 'container-logs.tf', '["logs:CreateLogStream", "logs:PutLogEvents"]', '["logs:*"]', T),
    ('policy without CreateLogStream', 'container-logs.tf', '"logs:CreateLogStream", ', '', T),
    ('policy resource *', 'container-logs.tf', '["${aws_cloudwatch_log_group.containers.arn}:*"]', '["*"]', T),
    ('policy resource without :*', 'container-logs.tf', '.arn}:*"]', '.arn}"]', T),
    ('policy not attached', 'main.tf', '  attach_custom_policy    = true\n', '', T),
    ('identity names another service account', 'main.tf', 'service_account = local.container_log_collector.service_account', 'service_account = "other"', T),
    ('identity names another namespace', 'main.tf', 'namespace       = local.container_log_collector.namespace', 'namespace       = "tooday"', T),
    ('identity gets an empty policy', 'main.tf', '[data.aws_iam_policy_document.container_logs_write.json]', '[]', T),
    ('values name another service account', 'addons.tf', 'name = local.container_log_collector.service_account', 'name = "other"', T),
    ('chart version 1.2', 'addons.tf', 'version    = "1.2.1"', 'version    = "1.2"', L),
    ('chart version other', 'addons.tf', 'version    = "1.2.1"', 'version    = "1.2.0"', T),
    ('legacy repository', 'addons.tf', 'oci://ghcr.io/fluent/helm-charts', 'https://fluent.github.io/helm-charts', T),
    ('set added', 'addons.tf', '  depends_on = [module.container_log_collector_identity]', '  set = [{ name = "rbac.create", value = "true" }]\n\n  depends_on = [module.container_log_collector_identity]', T),
    ('second values adds a key', 'addons.tf', '      config = {\n        env = {\n          LOG_REGION', '      rbac = { create = true }\n      config = {\n        env = {\n          LOG_REGION', T),
    ('third values', 'addons.tf', '    }),\n  ]\n\n  depends_on = [module.container_log_collector_identity]', '    }),\n    yamlencode({ rbac = { create = true } }),\n  ]\n\n  depends_on = [module.container_log_collector_identity]', T),
    ('log group name hard-coded to another', 'addons.tf', 'LOG_GROUP_NAME = aws_cloudwatch_log_group.containers.name', 'LOG_GROUP_NAME = "/other"', T),
    ('path reads every namespace', V, '/var/log/containers/*_tooday_*.log', '/var/log/containers/*.log', T),
    ('reads all of /var/log', V, 'path: /var/log/pods\n      type', 'path: /var/log\n      type', T),
    ('retry_limit removed', V, '        retry_limit: no_limits\n', '', T),
    ('retry_limit 5', V, 'retry_limit: no_limits', 'retry_limit: 5', T),
    ('storage.type memory', V, 'storage.type: filesystem', 'storage.type: memory', T),
    ('storage disabled', V, 'storage:\n  enabled: true', 'storage:\n  enabled: false', T),
    ('total limit removed', V, '        storage.total_limit_size: 500M\n', '', T),
    ('rbac.create true', V, 'create: false', 'create: true', T),
    ('automountToken true', V, 'automountToken: false', 'automountToken: true', T),
    ('auto_create_group', V, '        retry_limit: no_limits\n', '        retry_limit: no_limits\n        auto_create_group: true\n', T),
    ('second output', V, '    outputs:\n', '    outputs:\n      - name: stdout\n        match: "*"\n', T),
    ('second input', V, '    inputs:\n', '    inputs:\n      - name: cpu\n', T),
    ('scheduler.cap removed', V, '    scheduler.cap: 60\n', '', T),
    ('refresh_interval removed', V, '        refresh_interval: 10\n', '', T),
    ('read_from_head false', V, 'read_from_head: true', 'read_from_head: false', T),
    ('built-in json parser', V, '        parser: json-object', '        parser: json', T),
    ('reserve_data', V, '        parser: json-object', '        parser: json-object\n        reserve_data: true', T),
    ('pod-level token mount (overrides serviceAccount.automountToken)', V, TOP, TOP + 'automountServiceAccountToken: true\n', T),
    ('privileged container', V, TOP, TOP + 'securityContext:\n  privileged: true\n  allowPrivilegeEscalation: true\n', T),
    ('writable root filesystem', V, TOP, TOP + 'securityContext:\n  readOnlyRootFilesystem: false\n', T),
    ('extra writable host mount', V, TOP, TOP + 'extraVolumes:\n  - name: root\n    hostPath:\n      path: /\nextraVolumeMounts:\n  - name: root\n    mountPath: /host\n', T),
    ('another image', V, TOP, TOP + 'image:\n  repository: example.com/other\n  tag: latest\n', T),
    ('extra container env', V, TOP, TOP + 'env:\n  - name: AWS_REGION\n    value: us-east-1\n', T),
    ('service opened', V, TOP, TOP + 'service:\n  enabled: true\n', T),
    ('node selector skips nodes', V, TOP, TOP + 'nodeSelector:\n  only: here\n', T),
    ('resources removed', V, RES, '', T),
    ('memory limit 32Mi', V, 'memory: 256Mi', 'memory: 32Mi', T),
    ('tolerations removed', V, 'tolerations:\n  - operator: Exists\n', '', T),
    ('priority class removed', V, 'priorityClassName: system-node-critical\n', '', T),
    ('storage host path moved', V, 'storage:\n  enabled: true', 'storage:\n  enabled: true\n  hostPath: /etc', T),
    ('host volumes add /etc', V, 'hostVolumes:\n', 'hostVolumes:\n  - name: etc\n    hostPath:\n      path: /etc\n      type: Directory\n    mountPath: /etc/host\n', T),
    ('multiline parser removed', V, '        multiline.parser: cri\n', '', T),
    ('policy gets a second statement', 'container-logs.tf', '  statement {\n', '  statement {\n    sid       = "Read"\n    actions   = ["logs:FilterLogEvents"]\n    resources = ["*"]\n  }\n\n  statement {\n', T),
    ('role gets a second policy document', 'main.tf', SRC, SRC.replace('.json]', '.json, jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "logs:*", Resource = "*" }] })]'), T),
    ('role gets an extra managed policy', 'main.tf', SRC, SRC + '  additional_policy_arns  = { all = "arn:aws:iam::aws:policy/CloudWatchLogsFullAccess" }\n', T),
    ('app namespace also gets the role', 'main.tf', '  associations = {\n    this = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = local.container_log_collector.namespace\n', '  associations = {\n    app = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = "tooday"\n      service_account = "default"\n    }\n    this = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = local.container_log_collector.namespace\n', T),
    ('release does not wait for the identity', 'addons.tf', DEP, '  depends_on = [module.eks]', T),
    ('region hard-coded', 'addons.tf', 'LOG_REGION     = var.region', 'LOG_REGION     = "us-east-1"', T),
    ('infrequent access class', 'container-logs.tf', '"STANDARD"', '"INFREQUENT_ACCESS"', T),
    ('class not set', 'container-logs.tf', '  log_group_class             = "STANDARD"\n', '', T),
    ('memory request 1Gi', V, 'memory: 64Mi', 'memory: 1Gi', T),
    ('toleration narrowed', V, '  - operator: Exists', '  - key: dedicated\n    operator: Exists', T),
    ('priority class other', V, 'system-node-critical', 'system-cluster-critical', T),
]
print('TOTAL', len(M))
baseline = subprocess.run(['terraform', 'test', '-no-color', '-filter=tests/container_logs.tftest.hcl'], capture_output=True, text=True)
print('BASELINE', baseline.returncode)
if baseline.returncode != 0:
    print(baseline.stdout[-6000:], baseline.stderr[-3000:])
    sys.exit(1)
wrong = []
for index, (name, file, old, new, tool) in enumerate(M):
    if index % shards != shard:
        continue
    path = pathlib.Path(file)
    original = path.read_text()
    assert original.count(old) == 1, (name, original.count(old))
    path.write_text(original.replace(old, new))
    if tool == T:
        command = ['terraform', 'test', '-no-color', '-filter=tests/container_logs.tftest.hcl']
    else:
        command = ['tflint', '--format=compact']
    done = subprocess.run(command, capture_output=True, text=True)
    path.write_text(original)
    text = done.stdout + done.stderr
    failed = re.findall(r'run "([^"]+)"\.\.\. fail', text) if tool == T else re.findall(r'chart_version\)?', text)[:1]
    caught = done.returncode != 0 and bool(failed)
    print('CAUGHT' if caught else 'MISSED', '|', name, '|', ', '.join(failed), flush=True)
    if not caught:
        wrong.append(name)
        print('\n'.join('    ' + line for line in text.splitlines()[-25:]))
print('MISSED', wrong)
sys.exit(1 if wrong else 0)
