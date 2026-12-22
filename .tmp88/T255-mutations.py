import subprocess, os
E='external-secrets.tf'; A='addons.tf'; O='../k8s/overlays/production/external-secret.yaml'
ARNS="[aws_secretsmanager_secret.bff.arn, aws_secretsmanager_secret.bff_migrate.arn]"
MUT={
 'baseline':None,
 'missing-secret':(E,ARNS,"[aws_secretsmanager_secret.bff.arn]"),
 'every-secret':(E,ARNS,'["*"]'),
 'prefix':(E,ARNS,'["${aws_secretsmanager_secret.bff.arn}*", aws_secretsmanager_secret.bff_migrate.arn]'),
 'list-secrets':(E,'actions   = ["secretsmanager:GetSecretValue"]','actions   = ["secretsmanager:GetSecretValue", "secretsmanager:ListSecrets"]'),
 'all-actions':(E,'actions   = ["secretsmanager:GetSecretValue"]','actions   = ["secretsmanager:*"]'),
 'kms-statement':(E,'    resources = '+ARNS+'\n  }\n','    resources = '+ARNS+'\n  }\n\n  statement {\n    actions   = ["kms:Decrypt"]\n    resources = ["*"]\n  }\n'),
 'other-role':(E,"  role   = aws_iam_role.external_secrets.name",'  role   = "other"'),
 'trust-ec2':(E,'"pods.eks.amazonaws.com"','"ec2.amazonaws.com"'),
 'trust-no-tag':(E,'["sts:AssumeRole", "sts:TagSession"]','["sts:AssumeRole"]'),
 'other-service-account':(E,'  service_account = local.external_secrets.service_account','  service_account = "default"'),
 'chart-service-account':(A,'name   = local.external_secrets.service_account','name   = "eso"'),
 'overlay-new-secret':(O,None,"\n---\napiVersion: external-secrets.io/v1\nkind: ExternalSecret\nmetadata:\n  name: x\nspec:\n  dataFrom:\n    - extract:\n        key: tooday/production/other\n"),
 'overlay-one-less':(O,"        key: tooday/production/bff-migrate","        key: tooday/production/bff"),
 'terraform-rename':('secrets.tf','name                    = "tooday/${var.environment}/bff-migrate"','name                    = "tooday/${var.environment}/migrate"'),
 'no-depends-on':(A,"  depends_on = [aws_iam_role_policy.external_secrets_read, aws_eks_pod_identity_association.external_secrets]\n",""),
}
for name,c in MUT.items():
    if c:
        p,a,b=c; o=open(p).read()
        if a is None: n=o.rstrip('\n')+b
        else: assert o.count(a)==1,(name,o.count(a)); n=o.replace(a,b)
        open(p,'w').write(n)
    r=subprocess.run(['terraform','test','-no-color','-filter=tests/external_secrets.tftest.hcl'],capture_output=True,text=True)
    out=r.stdout+r.stderr
    print(f'## {name}: exit {r.returncode}'); [print('   ',l[:260]) for l in out.splitlines() if l.startswith('Error:') or 'External Secrets' in l or '역할' in l or 'Pod Identity' in l]
    if name=='baseline': print(out[-5000:])
    if c: open(p,'w').write(o)
