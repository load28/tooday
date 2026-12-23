D='deploy/terraform/data-stores.tf'; X='deploy/terraform/secrets.tf'
s=open(D).read(); a='resource "aws_security_group" "redis" {'
guard='''resource "terraform_data" "db_owner_password" {
  input = aws_db_instance.postgres.password_wo_version

  lifecycle {
    create_before_destroy = true
    ignore_changes        = [input]
    replace_triggered_by  = [aws_db_instance.postgres.password_wo_version]

    postcondition {
      condition     = self.output == var.db_owner_password_version
      error_message = "GUARD: raise db_owner_password_version once more"
    }
  }
}

'''
assert s.count(a)==1; open(D,'w').write(s.replace(a,guard+a))
x=open(X).read(); n='secret_string_wo_version = aws_secretsmanager_secret_version.db_owner.secret_string_wo_version'
assert x.count(n)==1; open(X,'w').write(x.replace(n,'secret_string_wo_version = terraform_data.db_owner_password.output'))
