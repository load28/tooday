from harness import *
W='apps/web/src/entities/task/'
V=('NO_COLOR=1 bunx vitest run src/entities/task src/features/insights > /tmp/v.log 2>&1; c=$?; grep -E "^ *FAIL " /tmp/v.log | sort -u | sed "s/^ *FAIL /(fail) /"; exit $c','apps/web')
A=W+'aggregates.ts'; S=W+'server-cache.ts'
run([
 ('다시 맞춘 뒤 무효화 안 함',[(S,"    aggregates.invalidate();\n","")],V),
 ('무효화가 집계만',[(A,"    summaries.invalidate();\n    insights.invalidate();","    summaries.invalidate();")],V),
 ('무효화가 인사이트만',[(A,"    summaries.invalidate();\n    insights.invalidate();","    insights.invalidate();")],V),
 ('델타 버전을 적지 않음',[(A,"      recordVersions(tasks);\n","")],V),
 ('적은 뒤 판정',[(A,"      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n      recordVersions(tasks);","      recordVersions(tasks);\n      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);")],V),
 ('버전을 낮출 수 있음',[(A,"const unreported = changes.filter(isUnreportedTask);","const unreported = changes;")],V),
 ('옛것 표시를 안 지움',[(A,"      outdated = false;\n","")],V),
 ('여러 쪽 중 마지막만 본다',[(A,"outdated ||= projects","outdated = projects")],V),
 ('업무 변경을 안 봄',[(A," || tasks.some(isUnreportedTask)","")],V),
 ('프로젝트 변경을 안 봄',[(A,"projects.some(isUnreportedProject) || ","")],V),
 ('프로젝트 seq를 안 적음',[(A,"      reportedProjectSeqs.set(id, syncSeq);\n","")],V),
 ('액션 뒤 버전 안 적음',[(A,"      recordVersions([change]);\n","")],V),
 ('액션 뒤 무효화 안 함',[(A,"      recordVersions([change]);\n      invalidate();","      recordVersions([change]);")],V),
 ('프로젝트 만든 뒤 무효화 안 함',[(A,"      reportedProjectSeqs.set(id, syncSeq);\n      invalidate();","      reportedProjectSeqs.set(id, syncSeq);")],V),
 ('실패한 이어받기 뒤 새로 고침 안 함',[(S,"readPages().finally(aggregates.refreshIfOutdated)","readPages().then(aggregates.refreshIfOutdated)")],V),
 ('정리에서 집계를 빼먹음',[(A,"      summaries.clear();\n","")],V),
 ('정리에서 인사이트를 빼먹음',[(A,"      insights.clear();\n","")],V),
])
