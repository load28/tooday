import json, subprocess
F = "src/features/tasks/task-fields.tsx"
W = "apps/web/"
src = open(W + F).read()
DIS = " disabled={draftStart === ''}"
CALL = "onApply(draftStart, draftDuration)"
SET = "setDraftStart(event.currentTarget.value)"
DUR = "useState(durationMin)"
M = {
  "00 그대로": [],
  "01 고치기 전": [(DIS, "")],
  "02 받은 시각이 빈지 봄": [(DIS, " disabled={startAt === ''}")],
  "03 늘 막음": [(DIS, " disabled")],
  "04 받은 시각과 다르면 막음": [(DIS, " disabled={draftStart !== startAt}")],
  "05 받은 시각과 같으면 막음": [(DIS, " disabled={draftStart === startAt}")],
  "06 aria-disabled만": [(DIS, " aria-disabled={draftStart === ''}")],
  "07 받은 시각을 넘김": [(CALL, "onApply(startAt, draftDuration)")],
  "08 빈 값이면 앞의 시각으로 적용": [(DIS, ""), (CALL, "onApply(draftStart || startAt, draftDuration)")],
  "09 빈 값을 무시": [(DIS, ""), (SET, "event.currentTarget.value && " + SET)],
  "10 한 번 비면 계속 막음": [(DIS, " disabled={emptied}"), (SET, "{ setEmptied((was) => was || event.currentTarget.value === ''); " + SET + "; }"), ("const [draftDuration,", "const [emptied, setEmptied] = useState(false);\n  const [draftDuration,")],
  "11 막지 않고 누를 때 아무것도 안 함": [(DIS, ""), (CALL, "draftStart !== '' && " + CALL)],
  "12 받은 기간을 넘김": [(CALL, "onApply(draftStart, durationMin)")],
  "13 기간도 바꿔야 풀림": [(DIS, " disabled={draftStart === '' || draftDuration === durationMin}")],
}
SCREENS = ["src/app/task-screens-offline.test.tsx", "src/app/task-screens-lost-answer.test.tsx", "src/app/new-task-leave.test.tsx"]
def run(files):
  subprocess.run(["bunx", "--no-install", "vitest", "run", "--reporter=json", "--outputFile=/tmp/out.json", *files], cwd=W, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
  r = json.load(open("/tmp/out.json"))
  return f"통과 {r['numPassedTests']} 실패 {r['numFailedTests']}"
for name, edits in M.items():
  s = src
  for a, b in edits:
    assert s.count(a) == 1, (name, a, s.count(a))
    s = s.replace(a, b)
  open(W + F, "w").write(s)
  print("@@", name, "| 새 테스트 파일:", run(["src/features/tasks/task-fields.test.tsx"]), "| 화면 테스트:", run(SCREENS), flush=True)
open(W + F, "w").write(src)
