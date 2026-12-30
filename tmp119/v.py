import sys,re
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
S='apps/web/src/features/projects/project-detail-screen.styles.ts'; D='apps/web/src/features/projects/project-detail-screen.tsx'; B='apps/web/src/shared/ui/press-button.tsx'
for v in sys.argv[1].split('+'):
    if v=='cv': sub(S,"row: { width: '100%' }","row: { width: '100%', contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 48px' }")
    if v=='plain': open(B,'w').write("import type { HTMLMotionProps } from 'framer-motion';\nexport type PressButtonProps = HTMLMotionProps<'button'>;\nexport function PressButton({ initial, whileTap, transition, ...props }: PressButtonProps) {\n  return <button {...(props as object)} />;\n}\n")
    if v=='watch':
        T='apps/web/src/app/task-events.ts'
        sub(T,"  let source: EventSource;\n","  let source: EventSource;\n  let silence: ReturnType<typeof setTimeout> | undefined;\n  const heard = () => {\n    clearTimeout(silence);\n    silence = setTimeout(() => {\n      source.close();\n      connect();\n    }, 62_500);\n  };\n")
        sub(T,"{ withCredentials: true });\n","{ withCredentials: true });\n    heard();\n    for (const event of ['open', 'ping', SYNC_CHANGE_EVENT]) source.addEventListener(event, heard);\n")
