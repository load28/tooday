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
    ('infrequent access class', 'container-logs.tf', '  deletion_protection_enabled = true\n', '  deletion_protection_enabled = true\n  log_group_class             = "INFREQUENT_ACCESS"\n', T),
    ('role gets a second policy document', 'main.tf', SRC, SRC.replace('.json]', '.json, jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "logs:*", Resource = "*" }] })]'), T),
    ('role gets an extra managed policy', 'main.tf', SRC, SRC + '  additional_policy_arns  = { all = "arn:aws:iam::aws:policy/CloudWatchLogsFullAccess" }\n', T),
    ('app namespace also gets the role', 'main.tf', '  associations = {\n    this = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = local.container_log_collector.namespace\n', '  associations = {\n    app = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = "tooday"\n      service_account = "default"\n    }\n    this = {\n      cluster_name    = module.eks.cluster_name\n      namespace       = local.container_log_collector.namespace\n', T),
    ('release does not wait for the identity', 'addons.tf', DEP, '  depends_on = [module.eks]', T),
    ('region hard-coded', 'addons.tf', 'LOG_REGION     = var.region', 'LOG_REGION     = "us-east-1"', T),
]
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
