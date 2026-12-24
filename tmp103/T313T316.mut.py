import re
src=open('tmp103/T313.mut.py').read().replace("entities/task/server-cache.ts'","entities/task/task-sync.ts'").replace('taskRows.applyWithSave','rows.tasks.applyWithSave')
exec(src)
