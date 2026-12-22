import json, subprocess

EPHEMERAL = [{"name": "debug", "image": "busybox"}]
LABELS = {"app": "probe"}


def pod_spec(restart, ephemeral):
    spec = {"restartPolicy": restart, "containers": [{"name": "app", "image": "busybox"}]}
    return {**spec, "ephemeralContainers": EPHEMERAL} if ephemeral else spec


def template(restart, ephemeral):
    return {"metadata": {"labels": LABELS}, "spec": pod_spec(restart, ephemeral)}


def specs(ephemeral):
    always, never = template("Always", ephemeral), template("Never", ephemeral)
    selected = {"selector": {"matchLabels": LABELS}, "template": always}
    return [
        ("apps/v1", "Deployment", selected),
        ("apps/v1", "ReplicaSet", selected),
        ("apps/v1", "DaemonSet", selected),
        ("apps/v1", "StatefulSet", {**selected, "serviceName": "probe"}),
        ("batch/v1", "Job", {"template": never}),
        ("batch/v1", "CronJob", {"schedule": "0 0 * * *", "jobTemplate": {"spec": {"template": never}}}),
        ("v1", "ReplicationController", {"selector": LABELS, "template": always}),
        ("v1", "Pod", pod_spec("Always", ephemeral)),
    ]


def create(api_version, kind, spec):
    body = {"apiVersion": api_version, "kind": kind, "metadata": {"name": "probe", "namespace": "default"}, "spec": spec}
    return subprocess.run(["kubectl", "create", "--dry-run=server", "-f", "-"], input=json.dumps(body), text=True, capture_output=True)


failed = False
for ephemeral in (False, True):
    for api_version, kind, spec in specs(ephemeral):
        result = create(api_version, kind, spec)
        expected = "cannot be set on create" if kind == "Pod" else "ephemeral containers not allowed in pod template"
        ok = (result.returncode != 0 and expected in result.stderr) if ephemeral else result.returncode == 0
        failed = failed or not ok
        print("OK " if ok else "BAD", f"ephemeral={ephemeral}", kind, (result.stdout + result.stderr).strip())
raise SystemExit(1 if failed else 0)
