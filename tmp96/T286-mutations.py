from harness import *
F=B+'modules/task/diagnosis.ts'; I=B+'modules/task/insights.ts'
T=bff(['src/modules/task/insights.test.ts'])
def m(name,a,b,f=F,t=T): return (name,[(f,a,b)],t)
run([
 m('표본 경계 5를 4로','MIN_GROUP_SAMPLE = 5','MIN_GROUP_SAMPLE = 4'),
 m('표본 경계 5를 6으로','MIN_GROUP_SAMPLE = 5','MIN_GROUP_SAMPLE = 6'),
 m('두 비율 표본 미만 허용','group.planned < MIN_GROUP_SAMPLE','group.planned < 1'),
 m('두 비율 표본 초과만','group.planned < MIN_GROUP_SAMPLE','group.planned <= MIN_GROUP_SAMPLE'),
 m('격차가 초과여야','>= GAP_POINTS','> GAP_POINTS'),
 m('과부하 하루도','overloadDays.length < MIN_OVERLOAD_DAYS','overloadDays.length < 1'),
 m('과부하 480 이상','day.plannedMinutes > OVERLOAD_MINUTES','day.plannedMinutes >= OVERLOAD_MINUTES'),
 m('과부하 격차 안 봄','    if (!isWeakerBy(overloadRate, normalRate)) return null;\n',''),
 m('약한 시간: 전체와 안 견줌','!isWeakerBy(rate, overallRate) || !isWeakerBy(rate, bestRate)','!isWeakerBy(rate, bestRate)'),
 m('약한 시간: 최고와 안 견줌','!isWeakerBy(rate, bestRate) || ',''),
 m('약한 시간: 최고가 전체 이상인지 안 봄',' || !isAtLeast(bestRate, overallRate)',''),
 m('가장 약한 것 동률에서 뒤의 것','worst.completionRate <= row.completionRate','worst.completionRate < row.completionRate'),
 m('가장 강한 것 동률에서 뒤의 것','best.completionRate >= row.completionRate','best.completionRate > row.completionRate'),
 m('요일 격차 안 봄','!worst || !isWeakerBy(worst.completionRate, overallRate)','!worst'),
 m('긴 일정 90 초과','task.durationMin >= LONG_TASK_MINUTES','task.durationMin > LONG_TASK_MINUTES'),
 m('이름 없는 프로젝트도','.filter(isNamedProject)','.filter((row): row is typeof row & { projectId: string; name: string } => true)'),
 m('멈춤 40% 이하','worst.completionRate >= STALLED_RATE','worst.completionRate > STALLED_RATE'),
 m('나아짐 경계','delta < TREND_POINTS','delta <= TREND_POINTS'),
 m('나빠짐 경계','delta > -TREND_POINTS','delta >= -TREND_POINTS'),
 m('밀린 일 critical 경계','count >= OVERDUE_CRITICAL_COUNT','count > OVERDUE_CRITICAL_COUNT'),
 m('심각도 순서 안 봄','SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || ',''),
 m('종류 순서 안 봄',' || INSIGHT_KINDS.indexOf(a.kind) - INSIGHT_KINDS.indexOf(b.kind)',''),
 m('다섯으로 안 자름','\n    .slice(0, MAX_INSIGHTS)',''),
 m('표본 부족이어도 규칙을 봄','insufficient || overallRate === null','overallRate === null',I),
 m('표본 부족이면 밀린 일도 안 봄','diagnose({ overdueCount, patterns })','patterns ? diagnose({ overdueCount, patterns }) : []',I),
 m('규칙 하나를 빠뜨리면 타입 오류',"  declining({","  unknownRule({",F,TYPE),
 m('규칙이 다른 종류를 돌려주면 타입 오류',"return { kind: 'declining', severity","return { kind: 'improving', severity",F,TYPE),
])
