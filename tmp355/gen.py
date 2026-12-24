import sys
B='claude/project-thread-2s7t3j'
src=open('/mnt/project-files/.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGREWNseTx5KNQ7YUMq7RYodBG/measure/gen.py').read().replace('claude/project-thread-9ftyxq',B).replace('tmp113','tmp355').replace("a.split(':',1)","a.split(':',1)")
src=src.replace("redis:7@","redis:7@")
exec(compile(src,'gen','exec'))
