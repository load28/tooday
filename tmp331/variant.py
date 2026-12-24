import sys
D='apps/web/src/features/tasks/task-detail-screen.tsx'
s=open(D).read()
P="    const { pathname } = router.state.location;\n"
C="router.state.location.pathname === pathname"
def r(a,b):
    global s
    assert s.count(a)==1,a
    s=s.replace(a,b)
for v in sys.argv[1].split('+'):
    if v=='build': r(P,"    const { pathname } = router.buildLocation({ to: '/tasks/$taskId', params: { taskId } });\n")
    if v=='resolved': r(P,"    const pathname = router.state.resolvedLocation?.pathname;\n")
    if v=='match': r(P,''); r(C,"router.matchRoute({ to: '/tasks/$taskId', params: { taskId } }, { pending: router.state.status === 'pending' })")
    if v=='opened': r(P,''); r('  const t = useT();\n  const deleteTask','  const t = useT();\n  const [openedAt] = useState(() => router.state.location.pathname);\n  const deleteTask'); r(C,'router.state.location.pathname === openedAt')
    if v=='idle': r(P,''); r(C,"router.state.status !== 'pending'")
    if v=='replace': r("navigate({ to: '/today' })","navigate({ to: '/today', replace: true })")
    if v=='starts': r(C,"pathname && router.state.location.pathname.startsWith('/tasks/')")
    if v=='one':
        r("(deleteTask.isError ? undefined : deleting)","(isDeleting ? deleting : undefined)"); r("isDeleting={deleteTask.isPending || deleteTask.isSuccess}","isDeleting={isDeleting}")
        r("  const task = tasks[0]","  const isDeleting = deleteTask.isPending || deleteTask.isSuccess;\n  const task = tasks[0]")
open(D,'w').write(s)
