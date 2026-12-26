import type { StepName } from './types';

/** G14: the stages the live view shows. Classify and route fold into their neighbours. */
export const STAGES = ['parse', 'extract', 'ground', 'validate', 'match', 'explain'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  parse: 'Parse',
  extract: 'Extract',
  ground: 'Ground',
  validate: 'Validate',
  match: 'Match',
  explain: 'Explain',
};

const FOLD: Partial<Record<StepName, Stage>> = { classify: 'parse', route: 'match' };

/** The stage a step belongs to, or null for steps that are not shown (finalize). */
export function stageOf(step: StepName): Stage | null {
  if ((STAGES as readonly string[]).includes(step)) return step as Stage;
  return FOLD[step] ?? null;
}
