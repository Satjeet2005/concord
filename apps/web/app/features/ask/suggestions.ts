/**
 * Example questions for the Ask drawer. Each one is answerable by a tool the backend really has
 * (apps/api/src/ask/tools.ts); test/ask-suggestions.test.tsx checks the tool names against that file.
 * There is no drafting chip: Ask is read-only (G10).
 */
export type Suggestion = {
  text: string;
  /** The Ask tool that answers it: `find_invoices`, `count_exceptions` or `summarize_by_vendor`. */
  tool: 'find_invoices' | 'count_exceptions' | 'summarize_by_vendor';
};

export const SUGGESTIONS: Suggestion[] = [
  { text: 'Which invoices are on hold?', tool: 'find_invoices' },
  { text: 'How much is at risk for each vendor?', tool: 'summarize_by_vendor' },
  { text: 'How many open exceptions are there for each code?', tool: 'count_exceptions' },
];
