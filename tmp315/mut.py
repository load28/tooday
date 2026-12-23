import subprocess, sys, pathlib
D = pathlib.Path('apps/web/src/entities/task')
R, I, S = D/'aggregate-reads.ts', D/'insights.ts', D/'summaries.ts'
T = ['src/entities/task/aggregate-reads.test.ts','src/entities/task/aggregate-retry.test.ts','src/entities/task/server-cache.test.ts','src/entities/task/summaries.test.ts','src/features/insights/insights-row-lock.test.tsx']
FIN = "        readings.delete(reading);\n        if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });\n"
M = [
 ('none', R, '', ''),
 ('E1 delete after readAgain', R, FIN, "        if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });\n        readings.delete(reading);\n"),
 ('E2 insights invalidate after end', I, "if (!signal.aborted) reads.invalidate();", "reads.invalidate();"),
 ('E3 summaries invalidate after end', S, "if (!signal.aborted) reads.invalidate();", "reads.invalidate();"),
 ('E4 summaries session signal only', S, "reads.read(queryKey, combined,", "reads.read(queryKey, signal,"),
 ('insights session signal only', I, "reads.read(queryKey, combined,", "reads.read(queryKey, signal,"),
 ('no delete', R, "        readings.delete(reading);\n", ""),
 ('no deferred', R, "        if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });\n", ""),
 ('always reread', R, "if (reading.outdated && !signal.aborted)", "if (!signal.aborted)"),
 ('reread when aborted', R, "if (reading.outdated && !signal.aborted)", "if (reading.outdated)"),
 ('exact false', R, "{ queryKey, exact: true }", "{ queryKey }"),
 ('reread root', R, "readAgain({ queryKey, exact: true })", "readAgain({ queryKey: rootKey })"),
 ('no cancel', R, "    void client.cancelQueries(filters);\n", ""),
 ('cancel only deferred', R, "    void client.cancelQueries(filters);\n", "    if (filters.exact) void client.cancelQueries(filters);\n"),
 ('cancel only immediate', R, "    void client.cancelQueries(filters);\n", "    if (!filters.exact) void client.cancelQueries(filters);\n"),
 ('no invalidate', R, "    void client.invalidateQueries(filters).catch(() => {});\n", ""),
 ('refetch without marking', R, "client.invalidateQueries(filters)", "client.refetchQueries({ ...filters, type: 'active' })"),
 ('isReading ignores aborted', R, " && !reading.signal.aborted", ""),
 ('isReading any key', R, "reading.queryHash === queryHash && ", ""),
 ('mark first only', R, "for (const reading of readings) reading.outdated = true;", "for (const reading of [...readings].slice(0, 1)) reading.outdated = true;"),
 ('mark last only', R, "for (const reading of readings) reading.outdated = true;", "for (const reading of [...readings].slice(-1)) reading.outdated = true;"),
 ('no mark', R, "      for (const reading of readings) reading.outdated = true;\n", ""),
 ('mark but cut all', R, "readAgain({ queryKey: rootKey, predicate: (query) => !isReading(query) });", "readAgain({ queryKey: rootKey });"),
 ('skip others when reading', R, "readAgain({ queryKey: rootKey, predicate: (query) => !isReading(query) });", "if (readings.size === 0) readAgain({ queryKey: rootKey });"),
 ('no throwIfAborted', R, "        signal.throwIfAborted();\n", ""),
 ('only on success', R, "        signal.throwIfAborted();\n        return result;\n", "        signal.throwIfAborted();\n        if (reading.outdated) readAgain({ queryKey, exact: true });\n        reading.outdated = false;\n        return result;\n      } catch (error) {\n        reading.outdated = false;\n        throw error;\n"),
 ('only on failure', R, "        signal.throwIfAborted();\n        return result;\n", "        signal.throwIfAborted();\n        reading.outdated = false;\n        return result;\n"),
 ('deferred in microtask', R, "readAgain({ queryKey, exact: true });", "queueMicrotask(() => readAgain({ queryKey, exact: true }));"),
 ('deferred in timer', R, "readAgain({ queryKey, exact: true });", "setTimeout(() => readAgain({ queryKey, exact: true }));"),
 ('insights old way', I, "if (!signal.aborted) reads.invalidate();", "if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey: rootKey });\n      void queryClient.invalidateQueries({ queryKey: rootKey }).catch(() => {});"),
 ('summaries old way', S, "if (!signal.aborted) reads.invalidate();", "if (signal.aborted) return;\n      void queryClient.cancelQueries({ queryKey });\n      void queryClient.invalidateQueries({ queryKey }).catch(() => {});"),
 ('insights read unwrapped', I, "return reads.read(queryKey, combined, () => transport.insights({ today, days }, combined));", "return transport.insights({ today, days }, combined);"),
 ('summaries read unwrapped', S, "reads.read(queryKey, combined, () => transport.summaries(combined))", "transport.summaries(combined)"),
 ('insights request w/o abort', I, "transport.insights({ today, days }, combined)", "transport.insights({ today, days }, signal)"),
 ('summaries request w/o abort', S, "transport.summaries(combined)", "transport.summaries(signal)"),
 ('request before registering', R, "      readings.add(reading);\n      try {\n        const result = await request();\n", "      const started = request();\n      await null;\n      readings.add(reading);\n      try {\n        const result = await started;\n"),
]
def run():
    p = subprocess.run(['bun','run','test',*T], cwd='apps/web', capture_output=True, text=True, timeout=240)
    o = p.stdout + p.stderr
    fails = sorted({l.strip()[:170] for l in o.splitlines() if l.strip().startswith('FAIL')})
    return p.returncode, fails, o
only = sys.argv[1:] 
for name, f, a, b in M:
    src = f.read_text()
    if a and src.count(a) < 1: print('##mut | NOMATCH |', name); continue
    f.write_text(src.replace(a, b) if a else src)
    try:
        code, fails, o = run()
        print('##mut |', 'KILLED' if code else 'SURVIVED', '|', name, '|', len(fails), '|', ' ;; '.join(x[-90:] for x in fails[:2]), flush=True)
        if name == 'none': print(o[-900:])
    except subprocess.TimeoutExpired:
        print('##mut | TIMEOUT |', name, flush=True)
    finally:
        f.write_text(src)
