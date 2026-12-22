import subprocess
import sys

part = int(sys.argv[1])
E, S, T, A = 'external-secrets.tf', 'secrets.tf', 'tests/external_secrets.tftest.hcl', 'addons.tf'
ROLE = '  assume_role_policy = data.aws_iam_policy_document.external_secrets_trust.json\n'
ASSOC = '  role_arn        = aws_iam_role.external_secrets.arn\n'
BFF = 'resource "aws_secretsmanager_secret" "bff" {\n'
RES = '    resources = [aws_secretsmanager_secret.bff.arn, aws_secretsmanager_secret.bff_migrate.arn]\n'
OTHER = '"arn:aws:iam::111122223333:role/other"'
FIX = '''  assert {
    condition     = length(aws_iam_role.external_secrets.managed_policy_arns) == 0 && length(aws_iam_role.external_secrets.inline_policy) == 0
    error_message = "FIX role: ${jsonencode([aws_iam_role.external_secrets.managed_policy_arns, aws_iam_role.external_secrets.inline_policy])}"
  }

  assert {
    condition     = aws_iam_role.external_secrets.permissions_boundary == null
    error_message = "FIX boundary"
  }

  assert {
    condition     = aws_eks_pod_identity_association.external_secrets.target_role_arn == null
    error_message = "FIX target"
  }

  assert {
    condition     = aws_secretsmanager_secret.bff.kms_key_id == null && aws_secretsmanager_secret.bff_migrate.kms_key_id == null
    error_message = "FIX kms"
  }
}
'''
M = {
    'baseline': [],
    'role-managed-policy-arns': [(E, ROLE, ROLE + '\n  managed_policy_arns = ["arn:aws:iam::aws:policy/SecretsManagerReadWrite"]\n')],
    'role-inline-policy-block': [(E, ROLE, ROLE + '\n  inline_policy {\n    name   = "extra"\n    policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "secretsmanager:*", Resource = "*" }] })\n  }\n')],
    'role-permissions-boundary': [(E, ROLE, ROLE + '  permissions_boundary = "arn:aws:iam::aws:policy/ReadOnlyAccess"\n')],
    'association-target-role': [(E, ASSOC, ASSOC + '  target_role_arn = ' + OTHER + '\n')],
    'secret-customer-key': [(S, BFF, BFF + '  kms_key_id              = "arn:aws:kms:ap-northeast-2:111122223333:key/00000000-0000-0000-0000-000000000000"\n')],
    'policy-condition': [(E, RES, RES + '\n    condition {\n      test     = "StringEquals"\n      variable = "secretsmanager:VersionStage"\n      values   = ["AWSPENDING"]\n    }\n')],
    'policy-not-resources': [(E, RES, RES.replace('resources ', 'not_resources '))],
    'policy-deny': [(E, RES, RES + '    effect    = "Deny"\n')],
    'trust-any-aws': [(E, '      identifiers = ["pods.eks.amazonaws.com"]\n    }\n', '      identifiers = ["pods.eks.amazonaws.com"]\n    }\n\n    principals {\n      type        = "AWS"\n      identifiers = ["*"]\n    }\n')],
    'trust-condition': [(E, '      identifiers = ["pods.eks.amazonaws.com"]\n    }\n', '      identifiers = ["pods.eks.amazonaws.com"]\n    }\n\n    condition {\n      test     = "StringEquals"\n      variable = "aws:RequestTag/kubernetes-namespace"\n      values   = ["other"]\n    }\n')],
    'chart-extra-values': [(A, '      name   = local.external_secrets.service_account\n    }\n', '      name   = local.external_secrets.service_account\n    }\n    namespaceOverride = "other"\n')],
}
FIXED = ['baseline', 'role-managed-policy-arns', 'role-inline-policy-block', 'role-permissions-boundary', 'association-target-role', 'secret-customer-key']
jobs = [(n, False) for n in M] + [(n, True) for n in FIXED]


def run(*a):
    r = subprocess.run(a, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


for name, fixed in jobs[::3][:3] if part == 0 else jobs[::3][3:]:
    edits = list(M[name])
    saved = {}
    for path, old, new in edits:
        saved.setdefault(path, open(path).read())
        text = open(path).read()
        assert text.count(old) == 1, (name, old, text.count(old))
        open(path, 'w').write(text.replace(old, new))
    if fixed:
        saved.setdefault(T, open(T).read())
        text = open(T).read()
        open(T, 'w').write(text.rstrip()[:-1] + '\n' + FIX)
    code, out = run('terraform', 'test', '-no-color', '-filter=tests/external_secrets.tftest.hcl')
    if code == 0 and not fixed:
        code, out = run('terraform', 'test', '-no-color')
    print(f'## {name}{" +FIX" if fixed else ""}: {"PASS" if code == 0 else "FAIL"} validate={run("terraform", "validate", "-no-color")[0]} fmt={run("terraform", "fmt", "-check")[0]}', flush=True)
    for l in out.splitlines():
        if l.startswith(('Error:', 'Success', 'Failure')) or 'tftest.hcl line' in l or 'FIX' in l or ' line ' in l:
            print('   ', l[:300])
    for path, text in saved.items():
        open(path, 'w').write(text)
