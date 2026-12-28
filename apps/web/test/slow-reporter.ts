import type { Reporter, TestModule } from 'vitest/node';

const SLOW_MS = 10_000;
const TOP = 5;

/**
 * Prints the slowest tests after every run, and a loud line for any test over 10 s, so the 20 s
 * timeout in vitest.config.ts cannot hide a slow regression. Exit code is unchanged.
 */
export default class SlowestReporter implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>) {
    const rows: { ms: number; name: string }[] = [];
    for (const m of modules)
      for (const t of m.children.allTests()) {
        const ms = t.diagnostic()?.duration;
        if (ms !== undefined)
          rows.push({ ms, name: `${m.moduleId.split('/test/')[1] ?? m.moduleId} > ${t.fullName}` });
      }
    rows.sort((a, b) => b.ms - a.ms);
    console.log(`\nSlowest ${TOP} web tests:`);
    for (const r of rows.slice(0, TOP)) console.log(`  ${(r.ms / 1000).toFixed(2)} s  ${r.name}`);
    const over = rows.filter((r) => r.ms > SLOW_MS);
    if (over.length > 0)
      console.log(
        `\nSLOW TEST WARNING: ${over.length} test(s) over ${SLOW_MS / 1000} s:\n${over.map((r) => `  ${(r.ms / 1000).toFixed(1)} s  ${r.name}`).join('\n')}`,
      );
  }
}
