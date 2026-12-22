import os
import subprocess

os.chdir('deploy/terraform')
E, S = 'external-secrets.tf', 'secrets.tf'
ROLE = '  assume_role_policy = data.aws_iam_policy_document.external_secrets_trust.json\n'
ASSOC = '  role_arn        = aws_iam_role.external_secrets.arn\n'
BFF = 'resource "aws_secretsmanager_secret" "bff" {\n'
M = {
    'baseline': None,
    'role-managed-policy-arns': (E, ROLE, ROLE + '  managed_policy_arns = ["arn:aws:iam::aws:policy/SecretsManagerReadWrite"]\n'),
    'role-description': (E, ROLE, ROLE + '  description = "x"\n'),
    'role-force-detach': (E, ROLE, ROLE + '  force_detach_policies = true\n'),
    'role-session-duration': (E, ROLE, ROLE + '  max_session_duration = 43200\n'),
    'secret-tags': (S, BFF, BFF + '  tags = { Owner = "x" }\n'),
    'association-other-region': (E, ASSOC, ASSOC + '  region = "us-east-1"\n'),
}
for name, change in M.items():
    if change:
        path, old, new = change
        saved = open(path).read()
        assert saved.count(old) == 1, name
        open(path, 'w').write(saved.replace(old, new))
    r = subprocess.run(['terraform', 'test', '-no-color', '-filter=tests/external_secrets.tftest.hcl'], capture_output=True, text=True)
    print(f'## {name}: {"PASS" if r.returncode == 0 else "FAIL"}', flush=True)
    text = r.stdout + r.stderr
    if r.returncode:
        print('@@ ' + text[text.index('Error:'):].replace('\n', '\n@@ ')[:5000], flush=True)
    if change:
        open(path, 'w').write(saved)
