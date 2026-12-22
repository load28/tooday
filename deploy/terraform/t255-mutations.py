import os
import subprocess
import sys

base = sys.argv[1] == 'main'
E, A, S, M = 'external-secrets.tf', 'addons.tf', 'secrets.tf', 'main.tf'
O = '../k8s/overlays/production/external-secret.yaml'
ARNS = '[aws_secretsmanager_secret.bff.arn, aws_secretsmanager_secret.bff_migrate.arn]'
ACT = 'actions   = ["secretsmanager:GetSecretValue"]'
RES = '    resources = ' + ARNS + '\n  }\n'
DEP = '[aws_iam_role_policy.external_secrets_read, aws_eks_pod_identity_association.external_secrets]'
SA = '  service_account = local.external_secrets.service_account'
EXTRACT = '    - extract:\n        key: tooday/production/bff-migrate'
NEW_ES = '\n---\napiVersion: external-secrets.io/v1\nkind: ExternalSecret\nmetadata:\n  name: x\nspec:\n  dataFrom:\n    - extract:\n        key: tooday/production/other\n'
SECOND = '\nresource "aws_iam_role_policy" "extra" {\n  name   = "extra"\n  role   = %s\n  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "secretsmanager:*", Resource = "*" }] })\n}\n'
ROLE = '  assume_role_policy = data.aws_iam_policy_document.external_secrets_trust.json\n'
ASSOC = '  role_arn        = aws_iam_role.external_secrets.arn\n'
BFF = '  name                    = "tooday/${var.environment}/bff"\n'
MIG = '  name                    = "tooday/${var.environment}/bff-migrate"\n'
SPOL = '  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = "*", Action = "secretsmanager:GetSecretValue", Resource = "*" }] })\n'
OVERLAY = {
    'overlay-new-secret': (O, None, NEW_ES),
    'overlay-one-less': (O, 'key: tooday/production/bff-migrate', 'key: tooday/production/bff'),
    'overlay-find': (O, EXTRACT, '    - find:\n        name:\n          regexp: tooday'),
    'overlay-metadata-policy-fetch': (O, EXTRACT, EXTRACT + '\n        metadataPolicy: Fetch'),
    'terraform-rename': (S, 'name                    = "tooday/${var.environment}/bff-migrate"', 'name                    = "tooday/${var.environment}/migrate"'),
}
HEAD = {
    'missing-secret': (E, ARNS, '[aws_secretsmanager_secret.bff.arn]'),
    'every-secret': (E, ARNS, '["*"]'),
    'prefix': (E, ARNS, '["${aws_secretsmanager_secret.bff.arn}*", aws_secretsmanager_secret.bff_migrate.arn]'),
    'list-secrets': (E, ACT, 'actions   = ["secretsmanager:GetSecretValue", "secretsmanager:ListSecrets"]'),
    'all-actions': (E, ACT, 'actions   = ["secretsmanager:*"]'),
    'kms-statement': (E, RES, RES + '\n  statement {\n    actions   = ["kms:Decrypt"]\n    resources = ["*"]\n  }\n'),
    'other-role': (E, '  role   = aws_iam_role.external_secrets.name', '  role   = "other"'),
    'trust-ec2': (E, '"pods.eks.amazonaws.com"', '"ec2.amazonaws.com"'),
    'trust-also-ec2': (E, '["pods.eks.amazonaws.com"]', '["pods.eks.amazonaws.com", "ec2.amazonaws.com"]'),
    'trust-no-tag': (E, '["sts:AssumeRole", "sts:TagSession"]', '["sts:AssumeRole"]'),
    'association-other-service-account': (E, SA, '  service_account = "default"'),
    'association-other-namespace': (E, '  namespace       = local.external_secrets.namespace', '  namespace       = "default"'),
    'association-other-role': (E, 'role_arn        = aws_iam_role.external_secrets.arn', 'role_arn        = "arn:aws:iam::111122223333:role/other"'),
    'chart-service-account': (A, 'name   = local.external_secrets.service_account', 'name   = "eso"'),
    'chart-namespace': (A, 'namespace        = local.external_secrets.namespace', 'namespace        = "eso"'),
    'both-service-account': (E, 'service_account = "external-secrets"', 'service_account = "eso"'),
    'chart-does-not-create-service-account': (A, 'create = true\n      name   = local.external_secrets.service_account', 'create = false\n      name   = local.external_secrets.service_account'),
    'chart-set-overrides-name': (A, '  depends_on = ' + DEP, '  set = [{ name = "serviceAccount.name", value = "eso" }]\n\n  depends_on = ' + DEP),
    'depends-without-policy': (A, DEP, '[aws_eks_pod_identity_association.external_secrets]'),
    'depends-without-association': (A, DEP, '[aws_iam_role_policy.external_secrets_read]'),
    'no-depends-on': (A, '  depends_on = ' + DEP + '\n', ''),
    'role-managed-policy-arns': (E, ROLE, ROLE + '  managed_policy_arns = ["arn:aws:iam::aws:policy/SecretsManagerReadWrite"]\n'),
    'role-inline-policy': (E, ROLE, ROLE + '\n  inline_policy {\n    name   = "extra"\n    policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "secretsmanager:*", Resource = "*" }] })\n  }\n'),
    'role-permissions-boundary': (E, ROLE, ROLE + '  permissions_boundary = "arn:aws:iam::aws:policy/ReadOnlyAccess"\n'),
    'association-target-role': (E, ASSOC, ASSOC + '  target_role_arn = "arn:aws:iam::111122223333:role/other"\n'),
    'association-policy': (E, ASSOC, ASSOC + '  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Deny", Action = "*", Resource = "*" }] })\n  disable_session_tags = true\n'),
    'association-no-session-tags': (E, ASSOC, ASSOC + '  disable_session_tags = true\n'),
    'bff-kms-key': (S, BFF, BFF + '  kms_key_id = "alias/other"\n'),
    'migrate-kms-key': (S, MIG, MIG + '  kms_key_id = "alias/other"\n'),
    'bff-secret-policy': (S, BFF, BFF + SPOL),
    'migrate-secret-policy': (S, MIG, MIG + SPOL),
    'bff-replica': (S, BFF, BFF + '\n  replica {\n    region = "us-east-1"\n  }\n'),
    'second-inline-policy': (E, None, SECOND % 'aws_iam_role.external_secrets.name'),
    'second-attached-policy': (E, None, '\nresource "aws_iam_role_policy_attachment" "extra" {\n  role       = aws_iam_role.external_secrets.name\n  policy_arn = "arn:aws:iam::aws:policy/SecretsManagerReadWrite"\n}\n'),
}
MARNS = 'external_secrets_secrets_manager_arns = ' + ARNS
MSA = '      namespace       = "external-secrets"\n      service_account = "external-secrets"'
MAIN = {
    'missing-secret': (M, MARNS, 'external_secrets_secrets_manager_arns = [aws_secretsmanager_secret.bff.arn]'),
    'every-secret': (M, MARNS, 'external_secrets_secrets_manager_arns = ["*"]'),
    'prefix': (M, MARNS, 'external_secrets_secrets_manager_arns = ["${aws_secretsmanager_secret.bff.arn}*", aws_secretsmanager_secret.bff_migrate.arn]'),
    'create-permission': (M, 'external_secrets_create_permission    = false', 'external_secrets_create_permission    = true'),
    'kms-statement': (M, 'external_secrets_create_permission    = false', 'external_secrets_create_permission    = false\n  policy_statements = [{ actions = ["kms:Decrypt"], resources = ["*"] }]'),
    'association-other-service-account': (M, MSA, '      namespace       = "external-secrets"\n      service_account = "default"'),
    'association-other-namespace': (M, MSA, '      namespace       = "default"\n      service_account = "external-secrets"'),
    'chart-service-account': (A, 'name   = "external-secrets"', 'name   = "eso"'),
    'chart-namespace': (A, 'namespace        = "external-secrets"', 'namespace        = "eso"'),
    'no-depends-on': (A, '  depends_on = [module.external_secrets_identity]\n', ''),
}
MUT = {'baseline': None, **(MAIN if base else HEAD), **OVERLAY}
shard = os.environ.get('SHARD')
if shard:
    i, n = map(int, shard.split('/'))
    MUT = {'baseline': None, **dict([x for x in MUT.items() if x[1]][i::n])}
only = os.environ.get('ONLY')
if only:
    MUT = {k: v for k, v in MUT.items() if k in only.split(',')}


def run(*args):
    r = subprocess.run(args, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def lines(out):
    return [l[:260] for l in out.splitlines() if l.startswith(('Error:', 'Success', 'Failure')) or 'tftest.hcl line' in l or '다르다' in l or '않는다' in l or '아니다' in l or '있다' in l]


for name, change in MUT.items():
    if change:
        path, old, new = change
        original = open(path).read()
        if old is None:
            text = original.rstrip('\n') + '\n' + new.lstrip('\n') if path == O else original + new
        else:
            assert original.count(old) == 1, (name, original.count(old))
            text = original.replace(old, new)
        open(path, 'w').write(text)
    print('    validate', run('terraform', 'validate', '-no-color')[0]) if change else None
    code, out = (0, '') if base else run('terraform', 'test', '-no-color', '-filter=tests/external_secrets.tftest.hcl')
    if code == 0:
        code, out = run('terraform', 'test', '-no-color')
    print(f'## {name}: {"PASS" if code == 0 else "FAIL"}', flush=True)
    for l in lines(out):
        print('   ', l)
    if code == 0 and change:
        print('    fmt', run('terraform', 'fmt', '-check', '-recursive')[0], 'tflint', run('tflint', '--format=compact')[0], flush=True)
    if name == 'baseline':
        print(out[-6000:], flush=True)
    if change:
        open(path, 'w').write(original)
