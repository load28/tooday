D='apps/web/src/features/projects/project-detail-screen.tsx';S='apps/web/src/features/projects/project-detail-screen.styles.ts';R='apps/web/src/shared/ui/row.tsx'
TEST='bun test ./scripts/signed-in-screens.test.ts -t "T384"'
MUTANTS=[('바꾸지 않음',D,'const isDone','const isDone'),
('truncate를 뺌',D,' truncate strike',' strike'),
('조건의 단위를 틀림',S,"@supports (height: 1lh)","@supports (height: 1zz)"),
('Row 여백 xl→lg',R,"paddingBlock: space.xl, minHeight: sizeVars.tapLg","paddingBlock: space.lg, minHeight: sizeVars.tapLg"),
]
