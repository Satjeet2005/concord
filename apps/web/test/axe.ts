import axe from 'axe-core';

/** Runs axe on `node`. color-contrast needs real layout (jsdom has none): the token contrast test covers it. */
export async function axeViolations(node: Element = document.body): Promise<string[]> {
  const res = await axe.run(node, { rules: { 'color-contrast': { enabled: false } } });
  return res.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );
}
