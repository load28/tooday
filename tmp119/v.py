import sys,re
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
S='apps/web/src/features/projects/project-detail-screen.styles.ts'; D='apps/web/src/features/projects/project-detail-screen.tsx'; B='apps/web/src/shared/ui/press-button.tsx'
for v in sys.argv[1].split('+'):
    if v=='cv': sub(S,"row: { width: '100%' }","row: { width: '100%', contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 48px' }")
    if v=='plain': open(B,'w').write("import type { HTMLMotionProps } from 'framer-motion';\nexport type PressButtonProps = HTMLMotionProps<'button'>;\nexport function PressButton({ initial, whileTap, transition, ...props }: PressButtonProps) {\n  return <button {...(props as object)} />;\n}\n")
    if v in('P401','T378','T379','T380','T381'):
        import subprocess; subprocess.check_call(['git','apply','tmp119/'+v+'.diff'])
