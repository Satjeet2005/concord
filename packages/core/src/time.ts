const PACIFIC = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The calendar date (YYYY-MM-DD) in America/Los_Angeles at a moment in time. Gemini's daily request
 * quota resets at midnight Pacific, so daily usage is counted per this date.
 */
export function pacificDate(at: Date | number): string {
  const parts = PACIFIC.formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
