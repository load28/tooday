import os, re, shutil, subprocess, sys, tempfile

SRC = os.getcwd()


def sub(path, old, new):
    s = open(path).read()
    assert s.count(old) == 1, (path, old)
    open(path, "w").write(s.replace(old, new))


def move_block(src, dst, head):
    s = open(src).read()
    i = s.index(head)
    j = s.index("\n}\n", i) + 3
    block = s[i:j]
    open(src, "w").write(s[:i] + s[j:])
    open(dst, "a").write("\n" + block)


def m1(d):
    sub(f"{d}/variables.tf", '  description = "관리형 노드 그룹의 최대 노드 수"\n', "")


def m2(d):
    sub(f"{d}/outputs.tf", '  description = "aws eks update-kubeconfig의 --region, production overlay의 <REGION>"\n', '  description = ""\n')


def m3(d):
    sub(f"{d}/variables.tf", '"RDS PostgreSQL 인스턴스 클래스"', '"ElastiCache Redis 노드 타입. 복제 그룹의 노드 2개에 같이 쓴다"')


def m4(d):
    move_block(f"{d}/variables.tf", f"{d}/main.tf", 'variable "kubernetes_version" {')


def m5(d):
    with open(f"{d}/variables.tf", "a") as f:
        f.write('\nvariable "unused_probe" {\n  description = "쓰이지 않는 변수"\n  type        = string\n  default     = ""\n}\n')


def m6(d):
    sub(f"{d}/main.tf", "locals {\n", "// probe\nlocals {\n")


def m7(d):
    sub(f"{d}/variables.tf", '  description = "EKS 클러스터의 쿠버네티스 버전"\n  type        = string\n', '  description = "EKS 클러스터의 쿠버네티스 버전"\n')


def m8(d):
    os.rename(f"{d}/main.tf", f"{d}/eks.tf")


def m9(d):
    sub(f"{d}/main.tf", 'version = "21.30.2"', 'version = "~> 21.30"')


def k1(d):
    sub(f"{d}/.tflint.hcl", 'preset  = "all"', 'preset  = "recommended"')


def k2(d):
    sub(f"{d}/.tflint.hcl", 'rule "terraform_module_pinned_source" {\n  enabled = false\n}\n\n', "")


def k3(d):
    sub(f"{d}/.tflint.hcl", '  preset  = "all"\n', "")


def k4(d):
    s = open(f"{d}/.tflint.hcl").read()
    open(f"{d}/.tflint.hcl", "w").write("config {\n  disabled_by_default = true\n}\n\n" + s)


M = {
    "M1": (m1, "terraform_documented_variables"),
    "M2": (m2, "terraform_documented_outputs"),
    "M3": (m3, "terraform_documented_variables"),
    "M4": (m4, "terraform_standard_module_structure"),
    "M5": (m5, "terraform_unused_declarations"),
    "M6": (m6, "terraform_comment_syntax"),
    "M7": (m7, "terraform_typed_variables"),
    "M8": (m8, "terraform_standard_module_structure"),
    "M9": (m9, "terraform_module_version"),
}
RECOMMENDED_PASSES = {"M4", "M6", "M8"}

cases = [("base", [], None)]
cases += [(n, [f], r) for n, (f, r) in M.items()]
cases += [("K1", [k1], None)]
cases += [(f"K1+{n}", [k1, f], None if n in RECOMMENDED_PASSES else r) for n, (f, r) in M.items()]
cases += [("K2", [k2], None)]
cases += [("K3", [k3], None)]
cases += [(f"K3+{n}", [k3, f], r) for n, (f, r) in M.items()]
cases += [("K4", [k4], None)]
cases += [(f"K4+{n}", [k4, f], r) for n, (f, r) in M.items()]

bad = []
for name, fns, rule in cases:
    d = tempfile.mkdtemp()
    shutil.rmtree(d)
    shutil.copytree(SRC, d, ignore=shutil.ignore_patterns(".terraform"))
    for fn in fns:
        fn(d)
    p = subprocess.run(["tflint", "--format=compact"], cwd=d, capture_output=True, text=True)
    out = (p.stdout + p.stderr).strip()
    rules = sorted(set(re.findall(r"\((terraform_[a-z_]+)\)", out)))
    if rule is None:
        ok = p.returncode == 0
    else:
        ok = p.returncode == 2 and rules == [rule]
    print(f"{'ok ' if ok else 'BAD'} {name}: exit={p.returncode} expect={rule or 'pass'} rules={rules}")
    for line in out.splitlines():
        print(f"      {line}")
    if not ok:
        bad.append(name)

print("mismatch:", bad)
sys.exit(1 if bad else 0)
