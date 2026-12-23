#!/usr/bin/env bash
# 인자: 임시 스크립트 폴더. 저장소 루트에서 실행한다.
M="$1"; R="$PWD"; S=packages/shared
git show 640bb33:$S/src/index.ts > /dev/null || exit 1
mk() { mkdir -p "$S/cmp/$1"; git archive "$2" $S/src | tar -x --strip-components=3 -C "$S/cmp/$1"; }
mk old 640bb33; mk new 9b3a287
mut() { cp -r $S/cmp/new "$S/cmp/$1"; sed -i "$3" "$S/cmp/$1/$2"; diff -q "$S/cmp/new/$2" "$S/cmp/$1/$2" > /dev/null && echo "## 안 바뀜 $1"; }
mut m1 task.ts 's/TASK_RANGE_MAX_DAYS = 62/TASK_RANGE_MAX_DAYS = 61/'
mut m2 fields.ts "s/, v.toLowerCase());/);/"
mut m3 sync.ts 's/^  deleted: v.boolean(),/  deleted: v.optional(v.boolean()),/'
mut m4 insights.ts 's/v.maxValue(6)/v.maxValue(7)/'
cp "$M/behave.ts" $S/cmp/behave.ts
for l in new m1 m2 m3 m4; do
  (cd $S/cmp && n=$l; [ $l = new ] && n=final; bun --no-install behave.ts ./old/index.ts ./$l/index.ts $n > /tmp/b.$l 2>&1) &
done
# d.ts: 공용 패키지만 다른 두 레포에서 앱의 선언을 뽑아 견준다
cp -a "$R" /tmp/oldrepo
(cd /tmp/oldrepo && rm -r $S/cmp $S/src && git archive 640bb33 $S/src | tar -x)
echo "링크: $(readlink /tmp/oldrepo/apps/bff/node_modules/@tooday/shared)"
cp -a /tmp/oldrepo /tmp/ctlrepo; sed -i 's/^  deleted: v.boolean(),/  deleted: v.optional(v.boolean()),/' /tmp/ctlrepo/$S/src/task.ts
emit() { (cd "$1/$2" && "$1/node_modules/.bin/tsc" -p . --noEmit false --emitDeclarationOnly --declaration --declarationMap false --outDir "/tmp/dts/$3/$2" > "/tmp/dts.$3.${2//\//_}" 2>&1; echo "exit $?" >> "/tmp/dts.$3.${2//\//_}"); }
ls $S/cmp > /dev/null; mkdir -p /tmp/keep
wait
mv $S/cmp /tmp/keep/cmp
for p in apps/bff apps/web packages/shared; do emit "$R" $p new & emit /tmp/oldrepo $p old & done
emit /tmp/ctlrepo apps/bff ctl &
wait
for l in new m1 m2 m3 m4; do cat /tmp/b.$l | cut -c1-600; done
for p in apps/bff apps/web packages/shared; do
  f=${p//\//_}
  echo "## d.ts $p 옛 $(find /tmp/dts/old/$p -name '*.d.ts' | wc -l)개 새 $(find /tmp/dts/new/$p -name '*.d.ts' | wc -l)개, 오류 옛 $(grep -c 'error TS' /tmp/dts.old.$f) 새 $(grep -c 'error TS' /tmp/dts.new.$f), 끝 옛 $(tail -1 /tmp/dts.old.$f) 새 $(tail -1 /tmp/dts.new.$f)"
  diff /tmp/dts.old.$f /tmp/dts.new.$f | cut -c1-300 | head -20
  diff -rq /tmp/dts/old/$p /tmp/dts/new/$p
done
echo "## 대조군(deleted를 선택으로) bff d.ts 다른 파일 $(diff -rq /tmp/dts/old/apps/bff /tmp/dts/ctl/apps/bff | wc -l)"
for a in bff web; do diff -r /tmp/dts/old/apps/$a /tmp/dts/new/apps/$a | cut -c1-400 | head -60; done
exit 0
