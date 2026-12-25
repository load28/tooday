F='apps/web/src/app/reload-on-missing-entry.ts'
TEST='cd apps/web; vitest run src/app/reload-on-missing-entry.test.ts'
MUTANTS=[('바꾸지 않음',F,'reload();','reload();'),
('버블로 들음',F,'  true,\n',''),
('늘 새로 엶',F,'    if (sessionStorage.getItem(reloadedKey)) return;\n',''),
('적어 두지 않음',F,"    sessionStorage.setItem(reloadedKey, '1');\n",''),
('파일을 가리지 않는 열쇠',F,"'tooday:reloaded:' + target.src","'tooday:reloaded:'"),
('미리 받기의 실패에도 엶',F,'!(target instanceof HTMLScriptElement)','!(target instanceof HTMLElement)'),
('모든 오류에 엶',F,'    if (!(target instanceof HTMLScriptElement)) return;\n',''),
('새로 열지 않음',F,'    location.reload();\n',''),
]
