import { ShieldCheck } from 'lucide-react';
import { Placeholder } from '../features/placeholder/Placeholder';

/** The shell reads this to draw the page header (title and subtitle) next to the utility pills. */
export const handle = { title: 'Eval scoreboard', subtitle: 'Detection quality by exception code' };

export default function Evals() {
  return <Placeholder title="Eval scoreboard" icon={ShieldCheck} ticket="U-11" />;
}
