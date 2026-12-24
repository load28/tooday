E='apps/web/src/entities/task/'; Y=E+'synced-rows.ts'; S=E+'source-rows.ts'
TEST=f'cd apps/web && bunx --no-install vitest run src/entities/task/synced-rows.test.ts src/entities/task/source-rows.test.ts'
MUTANTS=[
('잊을 때 들은 것도 잊음(main)',Y,"      await commitChanges(sink, takeOut(refs.filter(isUnchanged).map(({ id }) => id)));","      const gone = refs.filter(isUnchanged).map(({ id }) => id);\n      for (const id of gone) heard.delete(id);\n      await commitChanges(sink, takeOut(gone));"),
('받지 않은 것은 기억하지 않음',Y,"for (const { row, stamp } of news) heard.set(row.id, stamp);",""),
('같은 버전도 막음',Y," || isMissing({ id, stamp })",""),
('있는 행도 같은 버전을 받음',Y,"!present.has(ref.id) && isAsHeard(ref)","isAsHeard(ref)"),
('옛 행도 없으면 받음',Y,"!present.has(ref.id) && isAsHeard(ref)","!present.has(ref.id)"),
('있는 행도 받을지 물음',Y,"present.has(row.id) || acceptsNew(row)","acceptsNew(row)"),
('모두 받음',Y,"present.has(row.id) || acceptsNew(row)","true"),
('델타가 규칙을 넘기지 않음',S,"      acceptsNew,\n    );","    );"),
('떼어 내도 기억을 두기',Y,"      heard.clear();\n",""),
('지운 것을 기억하지 않음',Y,"for (const { id, stamp } of newer) heard.set(id, stamp);",""),
]
