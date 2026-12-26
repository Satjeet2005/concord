import type { StepOptions, StepRunner } from '../../src/pipeline/types';

/**
 * A stand-in for a Workflow step that behaves the way Workflows do for the things the pipeline
 * relies on: a finished step is memoised by name (a replay returns the stored result), and a
 * throwing step is retried (3 times for `llm`, once for `pure`) before the error is thrown to the
 * caller. `fail(name, attempt)` returns an error to throw on that attempt, or null.
 */
export class FakeSteps implements StepRunner {
  readonly results = new Map<string, unknown>();
  readonly attempts = new Map<string, number>();
  readonly ran: string[] = [];
  constructor(
    private readonly fail: (name: string, attempt: number) => Error | null = () => null,
  ) {}

  async do<T>(name: string, opts: StepOptions, fn: () => Promise<T>): Promise<T> {
    if (this.results.has(name)) return this.results.get(name) as T;
    const limit = opts.kind === 'llm' ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
      this.attempts.set(name, attempt);
      try {
        const err = this.fail(name, attempt);
        if (err) throw err;
        const r = await fn();
        this.results.set(name, r);
        this.ran.push(name);
        return r;
      } catch (e) {
        if (attempt > limit) throw e;
      }
    }
  }
}
